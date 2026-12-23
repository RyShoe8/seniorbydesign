import { collections, transaction } from "./db";
import { clientEmailsOn, deliverSafely, longDate, projectClients, projectName, queueEmails, wanting } from "./notifications";
import { orderStatusText, paymentStatusText, recordedStage, sheetText } from "./requests";
import { isComplete } from "./spaces";
import { sharepointConfigured } from "../sharepoint/client";
import type { Project } from "./types";

/** What clients were last told about a project. Kept on the project so every way of editing it is covered. */
/** Bumped when what "stage" means changes, so older records are replaced quietly instead of emailing everyone. */
const VIEW = 2;
export type ClientNotified = NonNullable<Project["clientNotified"]>;

export const clientView = (project: Pick<Project, "request" | "payment" | "paymentDetail" | "order" | "orderDetail" | "install" | "milestones">): Required<ClientNotified> => ({
  v: VIEW,
  // Kept as the sheet has it, so rewording how a status is shown never looks like a change to announce.
  stage: recordedStage(project),
  phase: project.request?.projectPhase || "",
  note: (project.request?.clientNotes || "").trim(),
  payment: paymentStatusText(project),
  // Without the release and the truck, which are announced in their own words below.
  order: orderStatusText({ order: project.order, orderDetail: project.orderDetail }),
  install: project.install || "",
  released: project.milestones?.released || "",
  truck: project.milestones?.truckLoaded || "",
});

/** The changes a client should hear about. Anything not recorded last time is only noted, never announced. */
export function clientChanges(prior: ClientNotified, now: Required<ClientNotified>) {
  const lines: string[] = [];
  if (now.stage && now.stage !== prior.stage) lines.push(`Status: ${sheetText(now.stage)}`);
  if (now.phase && now.phase !== prior.phase) lines.push(`Project phase: ${sheetText(now.phase)}`);
  // A late payment is a conversation for a person to have, not an automatic email.
  if (prior.payment !== undefined && now.payment !== prior.payment && now.payment !== "Overdue") lines.push(`Payment: ${now.payment}`);
  if (prior.order !== undefined && now.order !== prior.order) lines.push(`Order: ${now.order}`);
  if (prior.install !== undefined && now.install !== prior.install) lines.push(`Installation date: ${now.install ? longDate(now.install) : "to be confirmed"}`);
  // Only the first date counts as news; correcting it doesn't.
  if (now.released && !prior.released) lines.push("Your order is released, and SBD is now ordering your furnishings");
  if (now.truck && !prior.truck) lines.push("Your furnishings are loaded and on their way");
  const note = now.note && now.note !== prior.note ? now.note : "";
  return { lines, note };
}

/**
 * Call after a project is saved, from anywhere. Emails the project's client contacts when something
 * they follow has changed since they were last told. The first time a project is seen it only records
 * where things stand, so linking or importing never sends a burst of email; so does `quiet`.
 * Never throws: a failed email must not undo or block the edit that led to it.
 */
export async function announceProject(projectId: string, { quiet = false } = {}) {
  try {
    const c = await collections();
    const project = await c.projects.findOne({ _id: projectId });
    if (!project) return;
    const now = clientView(project);
    const prior = project.clientNotified?.v === VIEW ? project.clientNotified : undefined;
    const keys = Object.keys(now) as (keyof ClientNotified)[];
    if (prior && keys.every((key) => prior[key] === now[key])) return;
    const { lines, note } = prior ? clientChanges(prior, now) : { lines: [], note: "" };
    const tell = !quiet && !project.archived && clientEmailsOn() && (lines.length || note);
    const to = tell ? wanting(await projectClients(project), "updates") : [];
    const title = await projectName(project);
    const queued = await transaction(async (session) => {
      // Only one of two overlapping saves announces a change.
      const claimed = await c.projects.updateOne(
        { _id: projectId, ...(project.clientNotified ? { clientNotified: project.clientNotified } : { clientNotified: { $exists: false } }) },
        { $set: { clientNotified: now } }, { session },
      );
      if (!claimed.matchedCount || !to.length) return [];
      return queueEmails([{ projectId, action: "project-update", audience: "client", to, notice: {
        subject: `Update on ${title}`, heading: `An update on ${title}`,
        intro: "Senior By Design has updated your project. Here is what changed.",
        ...(lines.length ? { listTitle: "What changed", list: lines } : {}),
        ...(note ? { note: `A note from SBD: ${note}` } : {}),
        button: "View your project", optional: true,
      } }], session);
    });
    await deliverSafely(queued);
  } catch (error) {
    console.error("Client update email failed", error);
  }
}

/** Records where every not-yet-seen project stands, so its next change is announced rather than missed. */
export async function baselineProjects(projects: Project[]) {
  const c = await collections();
  for (const project of projects) {
    if (project.clientNotified?.v === VIEW) continue;
    await c.projects.updateOne(
      { _id: project._id, "clientNotified.v": { $ne: VIEW } },
      { $set: { clientNotified: clientView(project) } },
    );
  }
}

const QUIET_MINUTES = 30;
const MAX_LISTED = 12;
interface Shared { id: string; line: string; at: string }
/** Files and photo spaces a client can open. Quotes are left out: they have their own review email. */
export function sharedItems(project: Pick<Project, "documents" | "spaces">): Shared[] {
  return [
    ...project.documents.filter((doc) => !doc.hidden && !doc.historical && doc.category !== "Quotes").map((doc) => ({
      id: doc.id, at: doc.ingestedAt || "", line: `${doc.name}${(doc.revision || 1) > 1 ? " (updated version)" : ""}`,
    })),
    ...(project.spaces || []).filter(isComplete).map((space) => ({ id: `space:${space.id}`, at: space.updatedAt, line: `Before and after photos: ${space.name}` })),
  ];
}

/**
 * Run on a schedule. Tells clients about new files and photos in one email per project, once nothing
 * more has been added for half an hour. What is already there when a project is first seen, including
 * everything its first SharePoint check brings in, is only recorded.
 */
export async function announceSharedItems(until = Infinity, now = new Date()) {
  const c = await collections();
  const store = c.db.collection<{ _id: string; ids: string[] }>("portalClientSeen");
  const seen = new Map((await store.find({}).toArray()).map((row) => [row._id, row.ids]));
  for (const project of await c.projects.find({ archived: false }).toArray()) {
    if (Date.now() > until) return;
    try {
      const items = sharedItems(project), prior = seen.get(project._id);
      if (project.filesSync?.more) continue;
      if (!prior) {
        const waiting = sharepointConfigured() && (project.smartsheet || project.sheetQuoteRows?.length) && !project.filesSync;
        if (!waiting) await store.updateOne({ _id: project._id }, { $setOnInsert: { ids: items.map((item) => item.id) } }, { upsert: true });
        continue;
      }
      const fresh = items.filter((item) => !prior.includes(item.id));
      const settled = new Date(now.getTime() - QUIET_MINUTES * 60_000).toISOString();
      if (!fresh.length || fresh.some((item) => item.at > settled)) continue;
      const to = clientEmailsOn() ? wanting(await projectClients(project), "files") : [];
      const title = await projectName(project);
      const extra = fresh.length - MAX_LISTED;
      await transaction(async (session) => {
        const claimed = await store.updateOne({ _id: project._id, ids: prior }, { $set: { ids: [...prior, ...fresh.map((item) => item.id)] } }, { session });
        if (!claimed.matchedCount || !to.length) return;
        await queueEmails([{ projectId: project._id, action: "shared-items", audience: "client", to, notice: {
          subject: `New in your portal: ${title}`, heading: `New for ${title}`,
          intro: "Senior By Design has added to your project. You can open everything below in your portal.",
          listTitle: "What's new",
          list: [...fresh.slice(0, MAX_LISTED).map((item) => item.line), ...(extra > 0 ? [`And ${extra} more`] : [])],
          button: "View your project", optional: true,
        } }], session);
      });
    } catch (error) {
      console.error("New files email failed", project._id, error);
    }
  }
}
