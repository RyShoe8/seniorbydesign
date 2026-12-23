import { projectTitle } from "./names";
import { ObjectId, type ClientSession, type Filter } from "mongodb";
import { getUsersCollection } from "../db";
import { sendTransactionalEmail } from "../brevo";
import { collections } from "./db";
import { CONTACT, renderNotice, type Notice } from "./email";
import { wantsEmail, type EmailChoice } from "./email-choices";
import { accountOrigin } from "./origins";
import { actionMembership, emailKey, staffRole, showsInPortal } from "./policy";
import { quoteReady, quoteWord } from "./requests";
import type { Actor, Project, WorkflowEvent } from "./types";

/**
 * Every project email waits here until Brevo accepts it, so a failed send is retried instead of lost.
 * Records without `v` come from before delivery was switched on. They are never sent.
 */
const QUEUE_VERSION = 2;
const MAX_ATTEMPTS = 5;
const MINUTE = 60_000;
export interface QueuedEmail {
  _id: ObjectId;
  v: number;
  projectId: string;
  action: string;
  audience: "team" | "client";
  to: string[];
  replyTo: string;
  subject: string;
  html: string;
  text: string;
  state: "pending" | "sending" | "sent" | "failed";
  attempts: number;
  /** Not sent before this time. */
  nextAt: Date;
  createdAt: Date;
  attemptedAt?: Date;
  sentAt?: Date;
}
export const queueCollection = async () => (await collections()).db.collection<QueuedEmail>("portalNotifications");

/** Set PORTAL_CLIENT_EMAILS=off to stop project emails to clients without a code change. */
export const clientEmailsOn = () => (process.env.PORTAL_CLIENT_EMAILS || "").trim().toLowerCase() !== "off";

/** Who at SBD hears about client activity: every active staff account with client portal access that has not turned it off. */
export async function teamRecipients(): Promise<string[]> {
  const users = await (await getUsersCollection()).find({ disabled: { $ne: true }, portalAccess: true }).toArray();
  const staff = users.filter((user) => staffRole(user) && wantsEmail(user, "activity")).map((user) => emailKey(user.email));
  // With nobody to tell, the site's own inbox still hears about it.
  return staff.length ? [...new Set(staff)] : [emailKey(process.env.BREVO_ADMIN_EMAIL || CONTACT)];
}

export interface ClientContact { id: string; email: string; canApprove: boolean; /** Kinds of email they turned off. */ emailsOff?: string[] }
/** The addresses to use for an email people can turn off. */
export const wanting = (clients: ClientContact[], choice: EmailChoice) => clients.filter((client) => wantsEmail(client, choice)).map((client) => client.email);
/** Verified, active client accounts that can open this project. */
/** What an email calls a project: the same clean name the portal shows. */
export async function projectName(project: Pick<Project, "name" | "location" | "companyId">, session?: ClientSession) {
  const client = await (await collections()).organizations.findOne({ _id: project.companyId }, { session });
  return projectTitle(project, client?.name);
}
export async function projectClients(project: Project): Promise<ClientContact[]> {
  if (project.archived || !showsInPortal(project)) return [];
  const c = await collections();
  const ids = [project.companyId, project.operatorId];
  const active = new Set((await c.organizations.find({ _id: { $in: ids }, active: true }).toArray()).map((o) => o._id));
  const members = (await c.memberships.find({ organizationId: { $in: ids }, active: true }).toArray()).filter((m) =>
    active.has(m.organizationId) && (!m.projectIds || m.projectIds.includes(project._id)) && ObjectId.isValid(m.userId));
  const users = await (await getUsersCollection()).find({
    _id: { $in: members.map((m) => new ObjectId(m.userId)) }, disabled: { $ne: true },
    role: "external", emailVerifiedAt: { $type: "date" },
  }).project({ email: 1, emailsOff: 1 }).toArray();
  const contacts = new Map<string, ClientContact>();
  for (const user of users) {
    const id = user._id.toString(), email = String(user.email).toLowerCase();
    const memberships = members.filter((m) => m.userId === id && m.email.toLowerCase() === email);
    if (memberships.length) contacts.set(email, { id, email, canApprove: Boolean(actionMembership({ id, email, memberships }, project, true)), ...(user.emailsOff?.length ? { emailsOff: user.emailsOff } : {}) });
  }
  return [...contacts.values()];
}

interface Outgoing { projectId: string; action: string; audience: "team" | "client"; to: string[]; replyTo?: string; notice: Notice; /** The part of the project page the button opens. */ section?: string }

/** Adds emails to the queue. Each client address gets its own, so clients never see each other's. */
export async function queueEmails(items: Outgoing[], session?: ClientSession): Promise<ObjectId[]> {
  const now = new Date(), rows: QueuedEmail[] = [];
  for (const item of items) {
    const origin = accountOrigin(item.audience === "team" ? "staff" : "client");
    // Production always has one; a missing link target must not block the action being recorded.
    if (!origin) { console.error("Portal email skipped: no site address is configured"); continue; }
    const url = new URL(`/portal/projects/${encodeURIComponent(item.projectId)}${item.section ? `#${item.section}` : ""}`, origin).href;
    const email = renderNotice(item.notice, url, origin, item.audience);
    for (const to of item.audience === "team" ? [item.to] : item.to.map((address) => [address])) {
      if (!to.length) continue;
      rows.push({
        _id: new ObjectId(), v: QUEUE_VERSION, projectId: item.projectId, action: item.action, audience: item.audience,
        to, replyTo: item.replyTo || CONTACT, ...email, state: "pending", attempts: 0, nextAt: now, createdAt: now,
      });
    }
  }
  if (rows.length) await (await queueCollection()).insertMany(rows, { session });
  return rows.map((row) => row._id);
}

/**
 * Sends queued emails: the given ones straight after an action, or everything due when run on a schedule.
 * Each is claimed first, so two runs never send the same one. Never throws for a failed send.
 */
export async function deliverEmails(options: { ids?: ObjectId[]; until?: number } = {}) {
  let sent = 0, failed = 0;
  if (options.ids && !options.ids.length) return { sent, failed };
  const queue = await queueCollection();
  while (!options.until || Date.now() < options.until) {
    const now = new Date();
    const due: Filter<QueuedEmail> = {
      v: QUEUE_VERSION, attempts: { $lt: MAX_ATTEMPTS },
      ...(options.ids ? { _id: { $in: options.ids }, state: "pending" as const } : {
        $or: [
          { state: { $in: ["pending", "failed"] as const }, nextAt: { $lte: now } },
          // A run that stopped halfway through a send.
          { state: "sending" as const, attemptedAt: { $lt: new Date(now.getTime() - 15 * MINUTE) } },
        ],
      }),
    };
    const job = await queue.findOneAndUpdate(due, { $set: { state: "sending", attemptedAt: now }, $inc: { attempts: 1 } }, { sort: { createdAt: 1 }, returnDocument: "after" });
    if (!job) break;
    try {
      await sendTransactionalEmail(job.to.map((email) => ({ email })), job.subject, job.html, job.text, undefined, job.replyTo);
      await queue.updateOne({ _id: job._id }, { $set: { state: "sent", sentAt: new Date() }, $unset: { html: "", text: "" } });
      sent++;
    } catch (error) {
      console.error("Portal email failed", job._id.toString(), error instanceof Error ? error.message : error);
      // Waits 10, 20, 40, then 80 minutes between tries.
      await queue.updateOne({ _id: job._id }, { $set: { state: "failed", nextAt: new Date(Date.now() + 10 * MINUTE * 2 ** (job.attempts - 1)) } });
      failed++;
    }
  }
  return { sent, failed };
}
/** For use after a save: an email problem must never make a completed action look like it failed. */
export async function deliverSafely(ids: ObjectId[]) {
  try { await Promise.all(ids.map((id) => deliverEmails({ ids: [id] }))); } catch (error) { console.error("Portal email delivery failed", error); }
}

export const longDate = (value: string) =>
  new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

const REPORTS: Record<string, { team: string; client: string }> = {
  "report-payment": { team: "Payment reported", client: "payment update" },
  "report-delivery": { team: "Delivery reported", client: "delivery update" },
  "delivery-issue": { team: "Delivery issue reported", client: "delivery issue" },
  "request-install": { team: "Installation date requested", client: "installation date request" },
  "request-changes": { team: "Quote changes requested", client: "quote change request" },
};

/** Who hears about one recorded action, and what they are told. Nobody is emailed about what they did themselves, except as a receipt. */
export function workflowEmails(input: {
  project: Project; event: WorkflowEvent; actor: Pick<Actor, "id" | "email">; staff: boolean;
  organization?: string; clients: ClientContact[]; team: string[];
  /** The project's name as people read it. See projectName. */
  title: string;
  /** The report being answered. */
  report?: Pick<WorkflowEvent, "actorId" | "action" | "quote">;
}): Outgoing[] {
  const { project, event, actor, staff, clients, team, report, title } = input;
  const base = { projectId: project._id, action: event.action };
  const approvers = clients.filter((client) => client.canApprove).map((client) => client.email);
  const word = quoteWord({ kind: event.kind });
  const quote = event.quote ? `${word.charAt(0).toUpperCase()}${word.slice(1)} ${event.quote}` : "Quote";
  if (staff) {
    if (["send-quote", "reopen"].includes(event.action)) {
      const scope = project.scopes.find((item) => item.quote === event.quote);
      if (!scope || scope.approval === "Approved" || !quoteReady(project, scope)) return [];
      const revised = event.action === "send-quote" && scope.revision > 1
        // The final quote can carry the budget's number, and is not a revision of it.
        && !(scope.kind === "final" && (event.before as Pick<Project, "scopes"> | null)?.scopes?.find((item) => item.quote === scope.quote)?.kind === "budget");
      return [{ ...base, audience: "client", to: approvers, section: "quotes", notice: {
        subject: `${quote} is ready for your review: ${title}`,
        heading: revised ? `Your revised ${word} is ready` : `Your ${word} is ready to review`,
        intro: `Senior By Design has ${event.action === "reopen" ? `returned a ${word} to you for review` : revised ? `sent you a revised ${word}` : `sent you a ${word}`} for ${title}. You can approve it or request changes in your portal.`,
        listTitle: "Quote details", list: [`Quote: ${scope.quote}`, `Scope: ${scope.label}`, `Revision: ${scope.revision}`, ...(event.document ? [`Document: ${event.document.name}`] : [])],
        ...(event.action === "send-quote" && event.note ? { note: `Message from SBD: ${event.note}` } : {}),
        button: `Review ${word}`,
      } }];
    }
    if (event.action === "resolve-report" && report) {
      const what = REPORTS[report.action]?.client || "update";
      return [{ ...base, audience: "client", to: clients.filter((client) => client.id === report.actorId).map((client) => client.email), notice: {
        subject: `SBD answered your ${what}: ${title}`,
        heading: `An answer to your ${what}`,
        intro: `Senior By Design has ${event.resolution === "accepted" ? "accepted" : "declined"} your ${what} for ${title}.`,
        ...(report.quote ? { listTitle: "Details", list: [`Quote: ${report.quote}`] } : {}),
        note: `SBD's response: ${event.note}`,
        button: "View your project",
      } }];
    }
    return [];
  }
  const requested = (event.after as { requestedDate?: string } | null)?.requestedDate;
  const heading = event.action === "approve" ? `${quote} approved` : event.action === "submit-request" ? "New project request"
    : event.action === "request-changes" ? `Changes requested on ${quote.toLowerCase()}` : REPORTS[event.action]?.team;
  if (!heading) return [];
  const emails: Outgoing[] = [{ ...base, audience: "team", to: team, replyTo: actor.email, ...(event.quote ? { section: "quotes" } : {}), notice: {
    subject: `${heading}: ${title}`, heading,
    intro: `${actor.email}${input.organization ? ` from ${input.organization}` : ""} sent this through the client portal for ${title}.`,
    listTitle: "Details", list: [
      `Project: ${title}`,
      ...(event.quote ? [`Quote: ${event.quote}, revision ${event.revision}`] : []),
      ...(requested ? [`Requested date: ${longDate(requested)}`] : []),
    ],
    ...(event.note && event.action !== "approve" ? { note: `Their message: ${event.note}` } : {}),
    button: "Open project",
  } }];
  // The person's own copy is a receipt; the other people who can approve learn the decision was made.
  if (event.action === "approve")
    emails.push({ ...base, audience: "client", to: approvers, notice: {
      subject: `${quote} approved: ${title}`, heading: `Your ${word} approval is recorded`,
      intro: `${actor.email} approved a ${word} for ${title}. Senior By Design has been notified.`,
      listTitle: "What was approved", list: [`Quote: ${event.quote}`, `Revision: ${event.revision}`, ...(event.document ? [`Document: ${event.document.name}`] : [])],
      button: "View your project",
    } });
  if (event.action === "submit-request")
    emails.push({ ...base, audience: "client", to: clients.filter((client) => client.id === actor.id).map((client) => client.email), notice: {
      subject: `We received your request: ${title}`, heading: "We received your request",
      intro: `Thank you. Your request for ${title} is with the Senior By Design team, and we'll follow up with you.`,
      note: `Your request: ${event.note}`,
      button: "View your project",
    } });
  return emails;
}
