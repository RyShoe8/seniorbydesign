// Projects with no Smartsheet row of their own: usually test data from when the portal was set up.
import { collections, transaction } from "./db";
import { PortalError } from "./policy";
import type { Actor, Project } from "./types";

export interface Leftover {
  id: string; version: number; name: string; client: string;
  /** Archived projects are left out of the projects list unless staff ask to include them. */
  archived: boolean;
  /** How the project got into the portal. */
  origin: "import" | "typed" | "sheet" | "unknown";
  addedAt: string | null; addedBy: string;
  files: number; photos: number; quotes: number; approved: number; invoices: number;
  /** Recorded changes after it was added, not counting imports and syncs. */
  changes: number;
  /** Client accounts given access to this project by name. */
  people: number;
  /** Sheet rows shown on this project because it holds their quote number. Once it is removed, each becomes its own project. */
  rows: { name: string; quote: string }[];
}
const noRow = { smartsheet: { $exists: false } };
const AUTOMATIC = ["import", "import-rollback", "smartsheet-sync", "quickbooks-sync", "project-created", "files-imported"];

export async function leftoverProjects(): Promise<Leftover[]> {
  if (!process.env.SMARTSHEET_ACCESS_TOKEN) return [];
  const c = await collections();
  const projects = await c.projects.find(noRow).sort({ name: 1 }).toArray();
  if (!projects.length) return [];
  const ids = projects.map((project) => project._id);
  const [organizations, events, members, invoices] = await Promise.all([
    c.organizations.find({ _id: { $in: projects.map((project) => project.companyId) } }).toArray(),
    c.events.find({ projectId: { $in: ids } }).project<{ projectId: string; action: string; email: string; at: Date }>({ projectId: 1, action: 1, email: 1, at: 1 }).sort({ at: 1 }).toArray(),
    c.memberships.find({ projectIds: { $in: ids }, active: true }).toArray(),
    c.db.collection<{ projectId?: string }>("portalQuickBooksInvoices").find({ projectId: { $in: ids } }).project<{ projectId: string }>({ projectId: 1 }).toArray(),
  ]);
  return projects.map((project) => {
    const history = events.filter((event) => event.projectId === project._id), first = history[0];
    const was = (action: string) => history.some((event) => event.action === action);
    return {
      id: project._id, version: project.version, name: project.name,
      client: organizations.find((org) => org._id === project.companyId)?.name || "",
      archived: project.archived,
      origin: was("smartsheet-sync") ? "sheet" : was("import") ? "import" : was("project-created") ? "typed" : "unknown",
      addedAt: first ? first.at.toISOString() : null, addedBy: first?.email || "",
      files: project.documents.filter((document) => !document.historical).length,
      photos: (project.spaces || []).reduce((total, space) => total + (space.before ? 1 : 0) + (space.after ? 1 : 0), 0),
      quotes: project.scopes.length, approved: project.scopes.filter((scope) => scope.approval === "Approved").length,
      invoices: invoices.filter((invoice) => invoice.projectId === project._id).length,
      changes: history.filter((event) => !AUTOMATIC.includes(event.action)).length,
      people: members.filter((member) => member.projectIds?.includes(project._id)).length,
      rows: (project.sheetQuoteRows || []).map((row) => ({ name: row.name, quote: row.quote })),
    };
  });
}

/**
 * Takes chosen leftovers out of the portal. Each is moved whole to `portalRemovedProjects`, and its files and
 * history stay where they are, so a mistake can be undone. A project with its own sheet row is refused. Quote
 * rows attached to a removed project are not touched: the next sheet update makes each one its own project.
 */
export async function removeLeftovers(chosen: unknown, actor: Actor) {
  if (!process.env.SMARTSHEET_ACCESS_TOKEN) throw new PortalError("Smartsheet is not connected", 409);
  if (!Array.isArray(chosen) || !chosen.length || chosen.length > 200) throw new PortalError("Choose the projects to remove");
  const c = await collections();
  const removed = c.db.collection<Project & { removedAt: Date; removedBy: string }>("portalRemovedProjects");
  let attached = false;
  await transaction(async (session) => {
    attached = false;
    for (const item of chosen as { id?: unknown; version?: unknown }[]) {
      const project = await c.projects.findOne({ _id: String(item?.id ?? "") }, { session });
      if (!project || project.version !== item.version || project.smartsheet)
        throw new PortalError("A project on this list has changed. Nothing was removed. Check the refreshed list and try again.", 409);
      await removed.replaceOne({ _id: project._id }, { ...project, removedAt: new Date(), removedBy: actor.email }, { upsert: true, session });
      await c.projects.deleteOne({ _id: project._id, version: project.version }, { session });
      attached ||= Boolean(project.sheetQuoteRows?.length);
    }
  });
  return { attached };
}
