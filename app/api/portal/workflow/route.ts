import { announceProject } from "@/lib/portal/client-updates";
import { clientEmailsOn, deliverSafely, projectClients, projectName, queueEmails, teamRecipients, workflowEmails } from "@/lib/portal/notifications";
import { collections, transaction } from "@/lib/portal/db";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import {
  actionMembership,
  canRead,
  dateOnly,
  enumValue,
  isStaff,
  orders,
  payments,
  PortalError,
  text,
} from "@/lib/portal/policy";
import { requestStages, requestTypes, presentationStages } from "@/lib/portal/requests";
import { careTypes, quoteFiles } from "@/lib/portal/quotes";
import { checkCanOrder, operationalFields } from "@/lib/portal/project-fields";
import { visibleEvents } from "@/lib/portal/visibility";
import type { WorkflowEvent } from "@/lib/portal/types";
import { pushProjectSafely } from "@/lib/smartsheet/sync";
export const dynamic = "force-dynamic";
export async function GET(request: Request) {
  try {
    const actor = await requirePortalActor(),
      c = await collections(),
      id = new URL(request.url).searchParams.get("project") || "";
    const project = await c.projects.findOne({ _id: id });
    if (!project || !canRead(actor, project))
      throw new PortalError("Project not found", 404);
    // The latest activity, plus every quote decision and sheet status change however long ago: file syncs would push them out.
    const [recent, decisions] = await Promise.all([
      c.events.find({ projectId: id }).sort({ at: -1 }).limit(100).toArray(),
      c.events.find({
        projectId: id,
        $or: [
          { action: { $in: ["submit-request", "send-quote", "add-quote", "bind-quote", "approve", "request-changes", "reopen"] } },
          { action: "smartsheet-sync", before: { $ne: null }, $expr: { $ne: ["$before.request.sheetStatus", "$after.request.sheetStatus"] } },
        ],
      }).sort({ at: -1 }).limit(200).toArray(),
    ]);
    const seen = new Set(recent.map((event) => event._id));
    const events = [...recent, ...decisions.filter((event) => !seen.has(event._id))];
    const sheetStatus = (event: WorkflowEvent) => {
      if (event.action !== "smartsheet-sync" || !event.before) return undefined;
      const [before, after] = [event.before, event.after].map((state) => (state as { request?: { sheetStatus?: string } } | undefined)?.request?.sheetStatus);
      return after !== before ? after : undefined;
    };
    // Never expose raw import snapshots or source URLs through the activity feed.
    // Clients don't see entries about documents SBD has hidden.
    return json(
      visibleEvents(events, project.documents, isStaff(actor)).map(
        ({ _id, action, email, at, note, quote, revision, resolution, kind, ...event }) => ({
          ...(sheetStatus({ action, ...event } as WorkflowEvent) ? { sheetStatus: sheetStatus({ action, ...event } as WorkflowEvent) } : {}),
          _id,
          action,
          email,
          at,
          note,
          quote,
          revision,
          resolution,
          kind,
        }),
      ),
    );
  } catch (error) {
    return failure(error);
  }
}
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(),
      data = await body(request, 20000),
      c = await collections();
    const id = text(data.projectId, "Project"),
      action = text(data.action, "Action"),
      eventId = text(data.eventId, "Request ID", 100);
    if (!/^[a-f0-9-]{36}$/.test(eventId))
      throw new PortalError("Invalid request ID");
    const result = await transaction(async (session) => {
      let report: WorkflowEvent | null = null;
      const prior = await c.events.findOne({ _id: eventId }, { session });
      if (prior) {
        if (
          prior.actorId !== actor.id ||
          prior.projectId !== id ||
          prior.action !== action
        )
          throw new PortalError("Request ID already used", 409);
        return { emails: [], staff: isStaff(actor) };
      }
      const project = await c.projects.findOne({ _id: id }, { session });
      if (!project || !canRead(actor, project))
        throw new PortalError("Project not found", 404);
      if (project.version !== data.version)
        throw new PortalError(
          "Project changed. Refresh before continuing.",
          409,
        );
      const staff = isStaff(actor),
        membership = actionMembership(actor, project, action === "approve");
      if (!staff && !membership)
        throw new PortalError("Account administrator permission required", 403);
      const note = text(data.note, "Note", 2000, true);
      const event: WorkflowEvent = {
        _id: eventId,
        projectId: id,
        action,
        actorId: actor.id,
        email: actor.email,
        ...(membership ? { organizationId: membership.organizationId } : {}),
        at: new Date(),
        note,
        before: {
          payment: project.payment,
          paymentDetail: project.paymentDetail,
          order: project.order,
          orderDetail: project.orderDetail,
          install: project.install,
          scopes: project.scopes.map((s) => ({ ...s })),
          request: project.request ? { ...project.request } : null,
        },
        after: null,
      };
      if (action === "submit-request" || action === "update-request") {
        if (action === "update-request" && !staff) throw new PortalError("Only SBD can manage the request pipeline", 403);
        if (action === "submit-request" && project.request) throw new PortalError("This project already has a request. Ask SBD to update its scope.", 409);
        const receivedAt = action === "submit-request" ? new Date().toISOString().slice(0, 10) : dateOnly(data.receivedAt);
        if (!receivedAt) throw new PortalError("Enter the date received");
        const priorRequest = project.request;
        const quoteReferences = action === "submit-request" ? [] : project.request?.quoteReferences || project.scopes.map(s => s.quote);
        project.request = {
          ...priorRequest,
          quoteReferences,
          summary: text(data.summary, "Request summary", 2000),
          type: enumValue(data.type, requestTypes, "Project type"),
          receivedAt,
          stage: staff && action === "update-request" ? enumValue(data.stage, requestStages, "Request stage") : "New Request",
          assignedTo: staff ? text(data.assignedTo, "Assigned to", 200, true) : "",
          presentation: staff && action === "update-request" ? enumValue(data.presentation, presentationStages, "Presentation status") : "Not started",
        };
        if (staff && data.quotedAmount !== undefined && data.quotedAmount !== "") {
          const amount = Number(data.quotedAmount);
          if (!Number.isFinite(amount) || amount < 0 || amount > 1e10) throw new PortalError("Enter a valid quoted amount");
          project.request.quotedAmount = amount;
        }
        event.note = action === "submit-request" ? project.request.summary : text(data.note, "Update note", 2000);
      } else if (action === "send-quote") {
        if (!staff) throw new PortalError("Only SBD can send quotes", 403);
        const quote = text(data.quote, "Quote number", 100);
        const doc = project.documents.find((d) => d.id === data.documentId && d.category === "Quotes" && !d.historical);
        if (!doc) throw new PortalError("This quote file is no longer on the list. Refresh and try again.", 409);
        // Serialize quote assignment with imports and other project assignments.
        await c.db.collection<{ _id: string; version: number }>("portalLocks").updateOne(
          { _id: "imports" }, { $inc: { version: 1 } }, { upsert: true, session },
        );
        if (await c.projects.findOne({ _id: { $ne: id }, "scopes.quote": quote }, { session }))
          throw new PortalError(`Quote ${quote} is already used on another project`, 409);
        let scope = project.scopes.find((s) => s.quote === quote);
        // An older quote may carry a scope name typed by hand, which it keeps.
        const care = scope?.code === data.code ? scope : careTypes.find((type) => type.code === data.code);
        if (!care) throw new PortalError("Choose what the quote covers");
        // Pages opened before budgets were told apart don't say which it is.
        const kind = data.kind === undefined ? scope?.kind : enumValue(data.kind, ["budget", "final"] as const, "What this is");
        // An approved budget that needs no changes can go straight back out for final approval.
        const promoted = scope?.kind === "budget" && scope.approval === "Approved" && kind === "final";
        if (scope?.documentId === doc.id && scope.revisionConfirmed && !promoted) throw new PortalError("This file has already been sent for this quote", 409);
        if (project.scopes.some((s) => s !== scope && s.documentId === doc.id)) throw new PortalError("This file has already been sent for another quote", 409);
        if (!scope) {
          scope = { code: care.code, label: care.label, quote, approval: "Needs Approval", revision: 1 };
          project.scopes.push(scope);
        } else {
          if (scope.revisionConfirmed) scope.revision += 1;
          if (scope.code !== care.code) Object.assign(scope, { code: care.code, label: care.label });
          // The file this one replaces moves to the earlier versions.
          const earlier = project.documents.find((d) => d.id === scope!.documentId);
          if (earlier && earlier !== doc) earlier.historical = true;
        }
        Object.assign(scope, { ...(kind ? { kind } : {}), documentId: doc.id, revisionConfirmed: true, approval: "Needs Approval", changesRequested: false });
        delete doc.hidden;
        delete doc.removed; delete doc.skipped;
        if (project.request) {
          if (project.request.quoteReferences && !project.request.quoteReferences.includes(quote)) project.request.quoteReferences.push(quote);
          // A project on the sheet takes its stage from the sheet's Status.
          if (!project.request.sheetStatus && ["New Request", "Scoping", "Quote in Progress", "Quote Sent", "Presentation"].includes(project.request.stage))
            project.request.stage = kind === "budget" ? "Quote Sent" : "Awaiting Approval";
        }
        event.quote = quote; event.revision = scope.revision; if (kind) event.kind = kind; event.document = { ...doc };
      } else if (action === "remove-quote-file" || action === "restore-quote-file") {
        if (!staff) throw new PortalError("Only SBD can change the list of quote files", 403);
        const doc = quoteFiles(project)[action === "remove-quote-file" ? "ready" : "removed"].find((d) => d.id === data.documentId);
        if (!doc) throw new PortalError("This quote file is no longer on the list. Refresh and try again.", 409);
        if (action === "remove-quote-file") Object.assign(doc, { removed: true, hidden: true, skipped: true });
        else { delete doc.removed; delete doc.skipped; }
        event.note = doc.name; event.document = { ...doc };
      } else if (
        ["approve", "request-changes", "reopen"].includes(action)
      ) {
        const scope = project.scopes.find((s) => s.quote === data.quote);
        if (!scope) throw new PortalError("Quote not found");
        event.quote = scope.quote;
        event.revision = scope.revision;
        if (scope.kind) event.kind = scope.kind;
        if (action === "approve") {
          if (staff)
            throw new PortalError(
              "Approval must be submitted by an authorized client/operator account",
            );
          if (scope.approval === "Approved")
            throw new PortalError("This revision is already approved", 409);
          if (project.request?.quoteReferences && !project.request.quoteReferences.includes(scope.quote)) throw new PortalError("SBD must publish this quote for the current request before approval", 409);
          if (scope.changesRequested) throw new PortalError("SBD must address the requested changes before approval", 409);
          const doc = project.documents.find(
            (d) => d.id === scope.documentId && d.category === "Quotes" && !d.historical,
          );
          if (
            !doc ||
            !scope.revisionConfirmed ||
            scope.revision !== data.revision
          )
            throw new PortalError(
              "A confirmed current document revision is required",
              409,
            );
          scope.approval = "Approved";
          event.document = { ...doc };
          event.note = "Approved the identified quote and document revision.";
        } else {
          if (!note) throw new PortalError("Enter a reason");
          if (action === "reopen") {
            if (!staff)
              throw new PortalError(
                "Only SBD can reopen an approved quote",
                403,
              );
            if (!scope.changesRequested && scope.approval !== "Approved") throw new PortalError("This quote is already awaiting approval", 409);
            scope.approval = "Needs Approval";
            scope.changesRequested = false;
            if (project.request?.quoteReferences && !project.request.quoteReferences.includes(scope.quote)) project.request.quoteReferences.push(scope.quote);
          } else {
            if (staff) throw new PortalError("Change requests must come from a client or operator account", 403);
            if (project.request?.quoteReferences && !project.request.quoteReferences.includes(scope.quote)) throw new PortalError("SBD must publish this quote for the current request before approval", 409);
          if (scope.changesRequested) throw new PortalError("Changes have already been requested", 409);
            scope.approval = "Needs Approval";
            scope.changesRequested = true;
          }
        }
      } else if (action === "status") {
        if (!staff || !note)
          throw new PortalError("SBD staff and a reason are required", 403);
        if (data.field === "payment") {
          if (payments.includes(data.value as typeof payments[number])) {
            project.payment = enumValue(data.value, payments, "Payment");
            delete project.paymentDetail;
          } else operationalFields({ paymentDetail: data.value }, project, actor.role === "admin");
        }
        else if (data.field === "order") {
          if (!orders.includes(data.value as typeof orders[number])) {
            operationalFields({ orderDetail: data.value }, project, actor.role === "admin");
          } else {
          const order = enumValue(data.value, orders, "Order");
          if (order === "Ordered" && project.order !== "Ordered" && actor.role !== "admin") checkCanOrder(project);
          if (
            order === "Delivered" &&
            project.order !== "Ordered" &&
            actor.role !== "admin"
          )
            throw new PortalError(
              "Record the order before confirming delivery",
            );
          project.order = order;
          delete project.orderDetail;
          }
        } else if (data.field === "install")
          project.install = dateOnly(data.value);
        else throw new PortalError("Unknown status field");
      } else if (action === "operator-authority") {
        if (!staff || typeof data.value !== "boolean" || !note)
          throw new PortalError(
            "SBD staff, permission value, and a reason are required",
            403,
          );
        project.operatorApproval = data.value;
      } else if (
        [
          "report-payment",
          "report-delivery",
          "delivery-issue",
          "request-install",
        ].includes(action)
      ) {
        if (!note)
          throw new PortalError(
            "Enter the date, reference, and details of your request",
          );
        if (action === "request-install") {
          const requestedDate = dateOnly(data.value);
          if (!requestedDate)
            throw new PortalError("Enter the requested installation date");
          event.after = { requestedDate };
        }
      } else if (action === "resolve-report") {
        if (!staff || !note)
          throw new PortalError("SBD staff and a response are required", 403);
        report = await c.events.findOne(
          {
            _id: String(data.requestId),
            projectId: id,
            action: {
              $in: [
                "report-payment",
                "report-delivery",
                "delivery-issue",
                "request-install",
                "request-changes",
              ],
            },
            resolution: { $exists: false },
          },
          { session },
        );
        if (!report) throw new PortalError("Open report not found");
        const resolution = enumValue(
          data.resolution,
          ["accepted", "declined"] as const,
          "Resolution",
        );
        await c.events.updateOne(
          { _id: report._id },
          { $set: { resolution, resolvedBy: actor.id } },
          { session },
        );
        event.requestId = report._id;
        event.resolution = resolution;
        // Resolution and official status are deliberately separate actions, both visible in history.
      } else throw new PortalError("Unknown workflow action");
      project.version++;
      project.workflowTouched = true;
      project.updatedAt = new Date();
      event.after = event.after || {
        payment: project.payment,
        paymentDetail: project.paymentDetail,
        order: project.order,
        orderDetail: project.orderDetail,
        install: project.install,
        scopes: project.scopes,
        operatorApproval: project.operatorApproval,
        request: project.request,
      };
      await c.projects.replaceOne(
        { _id: id, version: Number(data.version) },
        project,
        { session },
      );
      await c.events.insertOne(event, { session });
      // Queued with the change itself, so an action is never recorded without its emails.
      const organization = membership && (await c.organizations.findOne({ _id: membership.organizationId }, { session }))?.name;
      const emails = await queueEmails(workflowEmails({
        project, event, actor, staff, organization, report: report || undefined, title: await projectName(project, session),
        clients: clientEmailsOn() ? await projectClients(project) : [], team: staff ? [] : await teamRecipients(),
      }), session);
      return { emails, staff };
    });
    await deliverSafely(result.emails);
    await pushProjectSafely(id);
    // A client's own request is acknowledged above; it isn't an update from SBD. A sent quote has its own email.
    await announceProject(id, { quiet: action === "send-quote" || (action === "submit-request" && !result.staff) });
    return json({ success: true, ...(result.staff ? { emailed: result.emails.length } : {}) });
  } catch (error) {
    return failure(error);
  }
}
