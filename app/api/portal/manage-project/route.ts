import { checkedProjectFolder } from "@/lib/sharepoint/auto";
import { sourceUrl } from "@/lib/sharepoint/files";
import { announceProject } from "@/lib/portal/client-updates";
import { randomUUID } from "crypto";
import { collections, transaction } from "@/lib/portal/db";
import { body, failure, json, requirePortalActor } from "@/lib/portal/server";
import { PortalError, text, showsInPortal } from "@/lib/portal/policy";
import { requestFields, operationalFields, quickUpdate, STAFF_UPDATE } from "@/lib/portal/project-fields";
import { setDocumentHidden } from "@/lib/portal/visibility";
import type { Project } from "@/lib/portal/types";
import { pushProjectSafely } from "@/lib/smartsheet/sync";
export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  try {
    const actor = await requirePortalActor(true),
      data = await body(request, 20000),
      c = await collections();
    if (data.action === "create") {
      const id = randomUUID();
      const name = text(data.name, "Project name");
      const companyId = text(data.companyId, "Organization");
      const operatorId = text(data.operatorId, "Operator", 300, true);
      const location = text(data.location, "Location");
      const address = text(data.address, "Address", 500);
      const summary = text(data.summary, "Summary", 4000, true);
      await transaction(async (session) => {
        for (const [organizationId, type] of [[companyId, "company"], ...(operatorId ? [[operatorId, "operator"]] : [])]) {
          if (!(await c.organizations.findOne({ _id: organizationId, type: type as "company" | "operator", active: true }, { session })))
            throw new PortalError(`Choose an active ${type === "company" ? "organization" : type}`);
        }
        const project: Project = {
          _id: id, sourceId: id, name, companyId, operatorId, location, address, summary,
          scopes: [], documents: [], payment: "Awaiting Confirmation" as const,
          order: "Awaiting Confirmation" as const, install: null, version: 1,
          archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date(),
        };
        if (data.type !== undefined) {
          project.request = requestFields(data);
          project.request.quoteReferences = [];
          project.workflowTouched = true;
        }
        operationalFields(data, project, actor.role === "admin");
        await c.projects.insertOne(project, { session });
        await c.events.insertOne({ _id: randomUUID(), projectId: id, action: "project-created",
          actorId: actor.id, email: actor.email, at: new Date(), note: "Project created", before: null, after: project }, { session });
      });
      await pushProjectSafely(id);
      await announceProject(id);
      return json({ id });
    }
    if (data.action === "document-visibility") {
      // Hides a document (every version) from clients, or shows it again. Staff always see it.
      const id = text(data.id, "Project ID");
      if (typeof data.hidden !== "boolean") throw new PortalError("Choose whether to hide or show the document");
      const updated = await transaction(async (session) => {
        const p = await c.projects.findOne({ _id: id }, { session });
        if (!p || !showsInPortal(p)) throw new PortalError("Project not found", 404);
        if (p.version !== data.version) throw new PortalError("Someone just changed this project. The list has been refreshed; please try again.", 409);
        const note = setDocumentHidden(p, text(data.documentId, "Document"), data.hidden as boolean);
        const document = p.documents.find((doc) => doc.id === data.documentId);
        p.version++;
        p.updatedAt = new Date();
        await c.projects.replaceOne({ _id: p._id, version: p.version - 1 }, p, { session });
        await c.events.insertOne({ _id: randomUUID(), projectId: p._id, action: data.hidden ? "document-hidden" : "document-shown", actorId: actor.id, email: actor.email, at: new Date(), note, document, before: null, after: null }, { session });
        return p.version;
      });
      return json({ success: true, version: updated });
    }
    if (data.action === "quick-update") {
      const id = text(data.id, "Project ID");
      const updated = await transaction(async (session) => {
        const p = await c.projects.findOne({ _id: id }, { session });
        if (!p || !showsInPortal(p)) throw new PortalError("Project not found", 404);
        if (p.version !== data.version) throw new PortalError("Someone just changed this project. The list has been refreshed; please try again.", 409);
        const before = structuredClone(p);
        const note = quickUpdate(p, data.field, data.value, actor.role === "admin");
        p.version++;
        p.updatedAt = new Date();
        await c.projects.replaceOne({ _id: p._id }, p, { session });
        await c.events.insertOne({ _id: randomUUID(), projectId: p._id, action: data.field === "bolFinal" ? STAFF_UPDATE : "project-updated", actorId: actor.id, email: actor.email, at: new Date(), note, before, after: p }, { session });
        return p.version;
      });
      await pushProjectSafely(id);
      await announceProject(id);
      return json({ success: true, version: updated });
    }
    await transaction(async (session) => {
      const p = await c.projects.findOne(
        { _id: text(data.id, "Project ID") },
        { session },
      );
      if (!p || !showsInPortal(p)) throw new PortalError("Project not found", 404);
      if (p.version !== data.version)
        throw new PortalError("Project changed. Reload before saving.", 409);
      const before = structuredClone(p);
      p.name = text(data.name, "Project name");
      p.location = text(data.location, "Location");
      p.address = text(data.address, "Address", 500);
      p.summary = text(data.summary, "Summary", 4000, true);
      const operatorId = text(data.operatorId, "Operator", 300, true);
      if (
        operatorId && !(await c.organizations.findOne(
          { _id: operatorId, type: "operator", active: true },
          { session },
        ))
      )
        throw new PortalError("Choose an active operator");
      if (operatorId !== p.operatorId) p.operatorApproval = false;
      p.operatorId = operatorId;
      if (typeof data.archived !== "boolean")
        throw new PortalError("Archive state required");
      p.archived = data.archived;
      if (data.filesFolder !== undefined) {
        const folder = String(data.filesFolder || "").trim();
        // Emptying the box hands the folder back to automatic matching.
        if (!folder) { delete p.filesFolder; delete p.filesFolderAuto; }
        else {
          const path = await checkedProjectFolder(p, folder);
          // A folder a person chose is kept as it is; saving the one the portal found changes nothing.
          if (sourceUrl(path) !== p.filesFolder) { p.filesFolder = sourceUrl(path); delete p.filesFolderAuto; }
        }
      }
      if (data.type !== undefined) {
        p.request = requestFields(data, p.request);
        p.request.quoteReferences ??= p.scopes.map(scope => scope.quote);
        p.workflowTouched = true;
      }
      operationalFields(data, p, actor.role === "admin");
      p.version++;
      p.updatedAt = new Date();
      await c.projects.replaceOne({ _id: p._id }, p, { session });
      await c.events.insertOne(
        {
          _id: randomUUID(),
          projectId: p._id,
          action: "project-updated",
          actorId: actor.id,
          email: actor.email,
          at: new Date(),
          note: "Project details updated",
          before,
          after: p,
        },
        { session },
      );
    });
    await pushProjectSafely(String(data.id));
    await announceProject(String(data.id));
    return json({ success: true, id: data.id });
  } catch (error) {
    return failure(error);
  }
}
