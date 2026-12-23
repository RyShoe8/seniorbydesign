import { randomUUID } from "crypto";
import { projectRoot, overlaps } from "./boundary";
import { collections } from "../portal/db";
import { PortalError } from "../portal/policy";
import type { Actor, Project } from "../portal/types";
import { changedFolders, listProjectFolders, MicrosoftError, readSourceFile, scanFolder, sharepointConfigured } from "./client";
import { planFiles, SOURCE_ROOT, sourcePath, sourceUrl, type ScannedFile } from "./files";
import { matchFolder, type FolderEntry } from "./match";
import { ingestFile } from "./ingest";
import { approvedFiles } from "./shared";

/** Automatic imports are recorded against this name in each project's history. */
const ROBOT: Actor = { id: "sharepoint", email: "SharePoint file sync", memberships: [] };
const MAX_BYTES = 100 * 1024 * 1024;

export interface FileBudget { files: number; until: number }

/** The folder list is read at most every few hours: listing the whole library takes many requests. */
export async function folderIndex(force = false): Promise<FolderEntry[]> {
  const c = await collections();
  const store = c.db.collection<{ _id: string; at: Date; folders: FolderEntry[] }>("portalFileIndex");
  const saved = await store.findOne({ _id: "folders" });
  if (!force && saved && Date.now() - saved.at.getTime() < 6 * 3600 * 1000) return saved.folders;
  const folders = await listProjectFolders();
  await store.updateOne({ _id: "folders" }, { $set: { at: new Date(), folders } }, { upsert: true });
  return folders;
}

/**
 * Finds the project's folder by its name and client. A folder set by a person or by the sheet is kept;
 * one the portal found is checked again, so a folder created later or renamed is picked up.
 */
export async function checkedProjectFolder(project: Project, folder: string) {
  const c = await collections();
  const owner = await c.organizations.findOne({ _id: project.companyId, active: true });
  const root = projectRoot(folder, project.name, owner?.name || "");
  const others = await c.projects.find({ _id: { $ne: project._id }, archived: false, filesFolder: { $type: "string", $ne: "" } })
    .project<Pick<Project, "companyId" | "filesFolder">>({ filesFolder: 1, companyId: 1 }).toArray();
  const overlapping = others.filter(other => overlaps(root, other.filesFolder!));
  if (overlapping.some(other => other.companyId !== project.companyId))
    throw new PortalError("This folder is used by another organization's project. Choose this project's own folder.", 409);
  // One client's projects may share a folder: staff approve which files go to which (see shared.ts).
  if (overlapping.some(other => sourcePath(other.filesFolder!).replace(/\/+$/, "").toLowerCase() !== root.toLowerCase()))
    throw new PortalError("This folder overlaps another project. Choose a dedicated project folder.", 409);
  return root;
}

async function findFolder(project: Project, index: FolderEntry[]) {
  if (project.filesFolder && !project.filesFolderAuto) return { folder: project.filesFolder };
  const c = await collections();
  const company = (await c.organizations.findOne({ _id: project.companyId }))?.name || "";
  const match = matchFolder(project.name, company, index);
  if ("error" in match) {
    if (project.filesFolderAuto) await c.projects.updateOne({ _id: project._id }, { $unset: { filesFolder: "", filesFolderAuto: "" } });
    return { error: `${match.error}. Set the folder under Edit project, or in the sheet's Portal Files Folder column.${match.candidates.length ? ` Possible folders: ${match.candidates.map((path) => path.split("/").slice(-2).join(" / ")).join("; ")}` : ""}` };
  }
  const folder = sourceUrl(match.path);
  await checkedProjectFolder(project, folder);
  if (folder !== project.filesFolder)
    await c.projects.updateOne({ _id: project._id }, { $set: { filesFolder: folder, filesFolderAuto: true } });
  return { folder };
}
const spent = (budget: FileBudget) => budget.files <= 0 || Date.now() > budget.until;

/**
 * Brings one project's SharePoint folder into the portal.
 *
 * Presentations and project documents are saved automatically as versioned copies: a new file is added,
 * a changed file becomes the next version, and an unchanged file is skipped without being downloaded.
 * Other files sync hidden so staff can share them using the normal visibility controls.
 */
export async function syncProjectFiles(project: Project, budget: FileBudget, index?: FolderEntry[]) {
  const c = await collections();
  // Taken before reading, so a decision made while files are copied is picked up by the next check.
  const at = new Date().toISOString();
  let added = 0, error = "", more = false, waiting = 0, shared = false;
  try {
    index ??= await folderIndex();
    const found = await findFolder(project, index);
    if (!found.folder) throw new PortalError(found.error || "No SharePoint folder found for this project");
    const root = await checkedProjectFolder(project, found.folder);
    const scanned: ScannedFile[] = await scanFolder(found.folder);
    const approved = await approvedFiles(project, root, scanned, index);
    ({ waiting, shared } = approved);
    const plan = planFiles(project.documents, approved.files);
    for (const file of plan.ingest) {
      if (spent(budget)) { more = true; break; }
      if (file.size && file.size > MAX_BYTES) {
        error = "Skipped files larger than the 100 MB limit.";
        continue;
      }
      // A large presentation takes a while to copy: leave it for the next run rather than run out of time mid-copy.
      if ((file.size || 0) > 30 * 1024 * 1024 && budget.until - Date.now() < 30000) { more = true; break; }
      budget.files--;
      const source = await readSourceFile(file.url);
      const fresh = await c.projects.findOne({ _id: project._id, archived: false });
      if (!fresh || fresh.filesFolder !== found.folder || fresh.companyId !== project.companyId || fresh.name !== project.name) throw new PortalError("Project folder changed. Check again.");
      const result = await ingestFile(
        fresh._id, fresh.version,
        // Earlier files in this run may already have moved the document on a version; the family keeps them together.
        { url: file.url, name: file.name, category: file.category, hidden: file.hidden, replacesId: fresh.documents.some((doc) => doc.id === file.replacesId && !doc.historical) ? file.replacesId : undefined, family: file.family, sourceModified: file.modified, sourceRev: file.sourceRev },
        source.bytes, ROBOT, source.sourceItemId, source.eTag,
      );
      if (result.added) added++;
      // Same contents as the copy already saved (for example, the file was only renamed or re-shared):
      // remember SharePoint's marker so it is not downloaded again next time.
      else if (file.replacesId)
        await c.projects.updateOne({ _id: fresh._id, "documents.id": file.replacesId }, { $set: { "documents.$.sourceETag": source.eTag } });
    }
  } catch (problem) {
    // Microsoft asked us to slow down. That is not a problem with this project, so nothing is recorded against it.
    if (problem instanceof MicrosoftError && [429, 503].includes(problem.code))
      return { project: project.name, added, more: true, error: "SharePoint is busy. The portal will try again shortly.", wait: problem.retryAfter || 60 };
    // Someone edited the project while a file was being copied: carry on from the new version next time.
    if (problem instanceof PortalError && /^Project (folder )?changed/.test(problem.message)) more = true;
    else error = problem instanceof PortalError ? problem.message : "The SharePoint folder could not be read";
  }
  await c.projects.updateOne({ _id: project._id }, {
    $set: { filesSync: { at, added, more, error, ...(waiting ? { waiting } : {}), ...(shared ? { shared } : {}) } },
  });
  return { project: project.name, added, more, error };
}

/** Where the check for changes has got to. `changed` and `recheck` hold the ids of projects still to be read. */
interface SyncState {
  _id: "state"; link?: string; waiting?: string[]; changed?: string[]; recheck?: string[];
  recheckedAt?: Date; retryAt?: Date; lockedUntil?: Date; lockId?: string;
}
const stateStore = async () => (await collections()).db.collection<SyncState>("portalFileIndex");
/** One scheduled check at a time. A run that is cut off frees the lock when it expires. Returns null if one is already running. */
async function locked<T>(run: () => Promise<T>): Promise<T | null> {
  const store = await stateStore(), now = new Date(), lockId = randomUUID();
  await store.updateOne({ _id: "state" }, { $setOnInsert: { _id: "state" } }, { upsert: true });
  const taken = await store.updateOne(
    { _id: "state", $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lt: now } }] },
    { $set: { lockedUntil: new Date(now.getTime() + 75_000), lockId } },
  );
  if (!taken.modifiedCount) return null;
  try { return await run(); }
  finally { await store.updateOne({ _id: "state", lockId }, { $unset: { lockedUntil: "", lockId: "" } }); }
}
const oldestFirst = (a: Project, b: Project) => (a.filesSync?.at || "").localeCompare(b.filesSync?.at || "");
async function syncedProjects() {
  return (await (await collections()).projects.find({
    archived: false,
    $or: [{ smartsheet: { $exists: true } }, { "sheetQuoteRows.0": { $exists: true } }],
  }).toArray()).sort(oldestFirst);
}

/**
 * Checks the SharePoint folder of every project that is on the sheet, finding the folder when needed, least recently
 * checked first. Stops when its budget of files or time is used up; the next run carries on from there.
 */
export async function syncAllFiles(limit: { files?: number; seconds?: number } = {}) {
  if (!sharepointConfigured()) return { configured: false, results: [] };
  // Set SHAREPOINT_FILE_SYNC=off to pause file copying without a code change.
  if (process.env.SHAREPOINT_FILE_SYNC === "off") return { configured: true, paused: true, results: [] };
  const results = await locked(async () => {
    const budget: FileBudget = { files: limit.files ?? 8, until: Date.now() + (limit.seconds ?? 40) * 1000 };
    const projects = await syncedProjects(), index = await folderIndex(), done = [];
    for (const project of projects) {
      if (spent(budget)) break;
      const result = await syncProjectFiles(project, budget, index);
      done.push(result);
      if (result.wait) break;
    }
    return done;
  });
  if (!results) throw new PortalError("A file check is already running. Try again in a minute.", 409);
  return { configured: true, results };
}

/** Every folder is read again this often, in case a change was missed. */
const RECHECK_HOURS = 6;
/**
 * The every-minute check. It asks Microsoft what changed and reads only the projects those changes belong to, plus any
 * project never checked before. Time left over goes to the periodic re-read of every folder.
 */
export async function syncChangedFiles(limit: { files?: number; seconds?: number } = {}) {
  if (!sharepointConfigured()) return { configured: false, results: [] };
  if (process.env.SHAREPOINT_FILE_SYNC === "off") return { configured: true, paused: true, results: [] };
  const budget: FileBudget = { files: limit.files ?? 12, until: Date.now() + (limit.seconds ?? 40) * 1000 };
  const results = await locked(async () => {
    const store = await stateStore();
    const state = (await store.findOne({ _id: "state" }))!;
    if (state.retryAt && state.retryAt > new Date()) return [];
    const pause = (seconds: number) => store.updateOne({ _id: "state" }, { $set: { retryAt: new Date(Date.now() + seconds * 1000) } });
    const projects = await syncedProjects();
    let found: Awaited<ReturnType<typeof changedFolders>>, restarted = !state.link;
    try {
      try { found = await changedFolders(state.link, state.waiting); }
      catch (problem) {
        // Microsoft no longer has the changes since our last call: start again from now and re-read every folder.
        if (!(problem instanceof MicrosoftError && problem.code === 410)) throw problem;
        restarted = true;
        found = await changedFolders();
      }
    } catch (problem) {
      if (problem instanceof MicrosoftError && [429, 503].includes(problem.code)) { await pause(problem.retryAfter || 60); return []; }
      throw problem;
    }
    const inside = (path: string, folder: string) => { const a = path.toLowerCase(), b = folder.replace(/\/+$/, "").toLowerCase(); return a === b || a.startsWith(b + "/"); };
    const paths = found.paths.filter((path) => inside(path, SOURCE_ROOT) && !inside(SOURCE_ROOT, path));
    let index = await folderIndex();
    const known = (path?: string) => index.some((entry) => entry.path.toLowerCase() === path?.toLowerCase());
    // A client or project folder that was just added or renamed: read the folder list again so its project can find it.
    const newFolder = paths.some((path) => path.slice(SOURCE_ROOT.length + 1).split("/").length <= 2 && !known(path));
    if (newFolder) index = await folderIndex(true);
    const folderOf = (project: Project) => project.filesFolder ? sourcePath(project.filesFolder).replace(/\/+$/, "") : undefined;
    const changed = new Set(state.changed);
    for (const project of projects) {
      const folder = folderOf(project);
      if (!project.filesSync || (project.filesDecidedAt && project.filesDecidedAt > project.filesSync.at) || (folder ? paths.some((path) => inside(path, folder)) : false) ||
        (newFolder && (!folder || (project.filesFolderAuto && !known(folder))))) changed.add(project._id);
    }
    const everything = restarted || !state.recheckedAt || Date.now() - state.recheckedAt.getTime() > RECHECK_HOURS * 3600 * 1000;
    const recheck = new Set(everything ? projects.map((project) => project._id) : state.recheck);
    // A project that could not be read is tried again after half an hour.
    for (const project of projects)
      if (project.filesSync?.error && Date.now() - Date.parse(project.filesSync.at) > 30 * 60_000) recheck.add(project._id);
    // Saved before any file is read, so a run that is cut off loses nothing.
    await store.updateOne({ _id: "state" }, {
      $set: { link: found.link, waiting: found.waiting, changed: [...changed], recheck: [...recheck], ...(everything ? { recheckedAt: new Date() } : {}) },
      $unset: { retryAt: "" },
    });
    const queue = [...projects.filter((project) => changed.has(project._id)), ...projects.filter((project) => !changed.has(project._id) && recheck.has(project._id))];
    const done = [];
    for (const project of queue) {
      if (spent(budget)) break;
      const result = await syncProjectFiles(project, budget, index);
      done.push(result);
      if (result.wait) { await pause(result.wait); break; }
      if (!result.more) await store.updateOne({ _id: "state" }, { $pull: { changed: project._id, recheck: project._id } });
    }
    return done;
  });
  return { configured: true, ...(results ? { results } : { running: true, results: [] }) };
}
