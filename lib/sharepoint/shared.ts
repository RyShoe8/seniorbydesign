/**
 * Folders shared by several projects of one client. No file reaches a project from a shared folder until
 * staff approve it there. A choice can cover one file or a whole folder; the closest one to the file wins.
 */
import { projectTitle } from "../portal/names";
import { createHash } from "crypto";
import { collections, transaction } from "../portal/db";
import { PortalError, showsInPortal } from "../portal/policy";
import type { Actor, PortalDocument, Project } from "../portal/types";
import { newerFile, newerVersion, sameAddress, sourcePath, versionsOf, type ScannedFile } from "./files";
import { matchFolder, revisionNumber, type FolderEntry } from "./match";
import { sortProject, suggestProject, versionKey, type Suggestion } from "./sort";

export interface FileChoice {
  _id: string; projectId: string; path: string; kind: "file" | "folder";
  /** "waiting" is a file or folder brought back from inside a rejected folder, so that it is asked about again. */
  choice: "approved" | "rejected" | "waiting"; by: string; at: Date;
}
/** "restore" takes back rejections; "ask" takes back a folder's approval, so new files in it wait again. */
export type Decision = "approved" | "rejected" | "restore" | "ask";
/**
 * Staff only have to look at "waiting" files, which look like this project's, and "misplaced" ones, which are in this
 * project but look like another's. "unsure" files could be anyone's, "older" ones are earlier versions or second copies
 * of another file, and "elsewhere" ones look like another project's. Those three can be left alone.
 */
export type FileState = "waiting" | "misplaced" | "unsure" | "older" | "elsewhere" | "approved" | "rejected";
const lower = (path: string) => path.replace(/\/+$/, "").toLowerCase();
const choiceId = (projectId: string, path: string) => createHash("sha256").update(`${projectId}\n${lower(path)}`).digest("hex");
const choiceStore = async () => (await collections()).db.collection<FileChoice>("portalFileChoices");
/** What the last read of each shared folder found, so the list opens without asking SharePoint. */
const folderStore = async () => (await collections()).db.collection<{ _id: string; at: Date; files: ScannedFile[] }>("portalSharedFolders");

/** The project and every other one of the same client that uses the same folder, found or about to be. */
export async function sharingProjects(project: Project, root: string, index: FolderEntry[]) {
  const c = await collections();
  const company = (await c.organizations.findOne({ _id: project.companyId }))?.name || "";
  const others = await c.projects.find({ _id: { $ne: project._id }, companyId: project.companyId, archived: false }).sort({ name: 1 }).toArray();
  return [project, ...others.filter((other) => {
    if (!showsInPortal(other)) return false;
    if (other.filesFolder) return lower(sourcePath(other.filesFolder)) === lower(root);
    const match = matchFolder(other.name, company, index);
    return "path" in match && lower(match.path) === lower(root);
  })];
}

/** The choice that covers a file: its own, or the nearest folder's. */
export function choiceFor(choices: FileChoice[], projectId: string, path: string) {
  const wanted = lower(path);
  return choices
    .filter((choice) => choice.projectId === projectId && (choice.kind === "file" ? lower(choice.path) === wanted : wanted.startsWith(`${lower(choice.path)}/`)))
    .sort((a, b) => b.path.length - a.path.length)[0];
}

export interface SortedFile {
  path: string; name: string; folder: string; category: string; state: FileState;
  /** This file is the current version of a document in this project. */
  here: boolean; suggestion: Suggestion; by?: string;
  /** For an "older" file, the one to use instead. */
  instead?: { name: string; folder: string; copy: boolean; approved: boolean };
}
export function sortFiles(project: Project, sharing: Project[], files: ScannedFile[], choices: FileChoice[], root: string): SortedFile[] {
  const candidates = sharing.map(sortProject);
  const sorted = files.map((file): SortedFile => {
    const path = sourcePath(file.url), inside = path.slice(root.length + 1);
    const suggestion = suggestProject(inside, candidates), found = choiceFor(choices, project._id, path), choice = found?.choice === "waiting" ? undefined : found;
    const copies = project.documents.filter((doc) => sameAddress(doc.url, file.url)), mine = suggestion.projectId === project._id;
    const here = copies.some((doc) => !doc.historical && !doc.removed);
    // A quote the client was sent can't be taken out, so it is never offered.
    const sent = copies.some((doc) => versionsOf(project.documents, doc).some((version) => project.scopes.some((scope) => scope.documentId === version.id)));
    const others = suggestion.projectId ? !mine : Boolean(suggestion.fits && !suggestion.fits.includes(project._id)) || Boolean(suggestion.notFor?.ids.includes(project._id));
    const taken = sharing.some((other) => other._id !== project._id && choiceFor(choices, other._id, path)?.choice === "approved");
    const state: FileState = choice ? choice.choice as "approved" | "rejected"
      // Alone in its folder, a project gets every file. A copy that was already here and fits here stays.
      : sharing.length < 2 || (copies.length > 0 && mine) ? "approved"
      : mine ? "waiting" : here ? (others && !sent ? "misplaced" : "unsure") : others || taken ? "elsewhere" : "unsure";
    return { path, name: file.name, folder: inside.split("/").slice(0, -1).join("/"), category: file.category, state, here, suggestion, ...(choice ? { by: choice.by } : {}) };
  });
  // The same file saved in two folders is asked about once: the copy already decided, or else the first by folder.
  const decided = (at: number) => sorted[at].state === "approved" ? 0 : sorted[at].state === "rejected" ? 1 : 2;
  const same = (a: ScannedFile, b: ScannedFile) => a.name.toLowerCase() === b.name.toLowerCase() && a.size !== undefined && a.size === b.size;
  const all = files.map((_, at) => at);
  const keeper = all.map((at) => all.filter((other) => same(files[at], files[other]) || other === at)
    .sort((a, b) => decided(a) - decided(b) || sorted[a].path.localeCompare(sorted[b].path))[0]);
  const keys = files.map((file) => versionKey(file.name, file.category, candidates));
  const usable = all.filter((at) => sorted[keeper[at]].state !== "rejected");
  // A file with no category replaces another only when its name has a revision number, and never one that has a category.
  const replaces = (other: number, at: number) => Boolean(files[other].category) || (!files[at].category && revisionNumber(files[other].name) !== null);
  // Documents already in this project count too, wherever they came from.
  const current = project.documents.filter((doc) => !doc.historical && !doc.removed && doc.category !== "Quotes")
    .map((doc) => ({ name: doc.name, key: versionKey(doc.name, doc.category, candidates), rev: doc.sourceRev, modified: doc.sourceModified }));
  return sorted.map((file, at) => {
    if (!["waiting", "unsure"].includes(file.state) || file.here) return file;
    const inProject = current.find((doc) => doc.key === keys[at] && newerVersion(doc, files[at]) && (files[at].category || doc.rev !== undefined || revisionNumber(doc.name) !== null));
    if (inProject) return { ...file, state: "older", instead: { name: inProject.name, folder: "", copy: false, approved: true } };
    const newest = usable.filter((other) => other === at || (keys[other] === keys[at] && replaces(other, at))).reduce((best, other) => newerFile(files[other], files[best]) ? other : best, at);
    const copy = keeper[at] !== at, instead = copy ? keeper[at] : keeper[newest];
    if (instead === at) return file;
    const { name, folder, state } = sorted[instead];
    return { ...file, state: "older", instead: { name, folder, copy, approved: state === "approved" } };
  });
}

/** Keeps only the files a project may take, and counts the suggestions staff still have to decide. */
export async function approvedFiles(project: Project, root: string, scanned: ScannedFile[], index: FolderEntry[]) {
  const sharing = await sharingProjects(project, root, index);
  if (sharing.length > 1) await (await folderStore()).updateOne({ _id: lower(root) }, { $set: { at: new Date(), files: scanned } }, { upsert: true });
  const choices = await (await choiceStore()).find({ projectId: { $in: sharing.map((entry) => entry._id) } }).toArray();
  const sorted = sortFiles(project, sharing, scanned, choices, root);
  return { shared: sharing.length > 1, files: scanned.filter((_, at) => sorted[at].state === "approved"), waiting: sorted.filter((file) => file.state === "waiting").length };
}

/** The list staff work through for one project. `shared` is empty when the folder is the project's own. */
export async function reviewFiles(project: Project, root: string, index: FolderEntry[]) {
  const sharing = await sharingProjects(project, root, index), others = sharing.filter((entry) => entry._id !== project._id);
  if (!others.length) return { shared: [], files: [], folders: [], at: null };
  const saved = await (await folderStore()).findOne({ _id: lower(root) });
  const choices = await (await choiceStore()).find({ projectId: { $in: sharing.map((entry) => entry._id) } }).toArray();
  // Folders whose new files arrive without asking.
  const folders = choices.filter((entry) => entry.projectId === project._id && entry.kind === "folder" && entry.choice === "approved" && lower(entry.path).startsWith(`${lower(root)}/`))
    .map(({ path }) => ({ path, name: path.slice(root.length + 1) })).sort((a, b) => a.name.localeCompare(b.name));
  const company = await (await collections()).organizations.findOne({ _id: project.companyId });
  return { shared: others.map((other) => ({ id: other._id, name: projectTitle(other, company?.name) })), folders, files: sortFiles(project, sharing, saved?.files || [], choices, root), at: saved?.at.toISOString() || null };
}

/** A file a person added to a project themselves needs no second approval. */
export async function approveOwnFile(projectId: string, url: string, actor: Actor) {
  const path = sourcePath(url);
  await (await choiceStore()).updateOne({ _id: choiceId(projectId, path) }, { $set: { projectId, path, kind: "file", choice: "approved", by: actor.email, at: new Date() } }, { upsert: true });
}

/** Rejecting hides a copy that is already in the project; approving or restoring it brings it back. SharePoint is never changed. */
function applyToCopies(project: Project, choices: FileChoice[], changed: { path: string; kind: FileChoice["kind"] }[]) {
  const documents = structuredClone(project.documents);
  let touched = false;
  for (const doc of documents.filter((entry) => !entry.historical)) {
    let path: string;
    try { path = sourcePath(doc.url); } catch { continue; } // An older file that never came from SharePoint.
    if (!changed.some((entry) => entry.kind === "file" ? lower(entry.path) === lower(path) : lower(path).startsWith(`${lower(entry.path)}/`))) continue;
    const choice = choiceFor(choices, project._id, path)?.choice;
    const versions: PortalDocument[] = versionsOf(documents, doc);
    if (choice === "rejected" && !doc.removed) {
      const sent = project.scopes.find((scope) => scope.documentId && versions.some((version) => version.id === scope.documentId));
      if (sent) throw new PortalError(`${doc.name} was sent to the client as quote ${sent.quote}, so it can't be rejected here. Nothing was changed.`, 409);
      // Remembered, so bringing it back never shows clients something staff had hidden.
      for (const version of versions) Object.assign(version, { ...(version.hidden ? { hiddenBefore: true } : {}), hidden: true, removed: true });
      touched = true;
    } else if (choice !== "rejected" && doc.removed) {
      for (const version of versions) {
        delete version.removed;
        if (["Presentations", "Documents"].includes(version.category) && !version.hiddenBefore) delete version.hidden;
        delete version.hiddenBefore;
      }
      touched = true;
    }
  }
  return touched ? documents : null;
}

/** Records staff's decision on files and folders for one project. Approved files arrive with the next check, within about a minute. */
export async function decideFiles(projectId: string, root: string, index: FolderEntry[], items: { path: string; kind: FileChoice["kind"] }[], choice: Decision, actor: Actor) {
  const c = await collections(), store = await choiceStore();
  await transaction(async (session) => {
    const project = await c.projects.findOne({ _id: projectId, archived: false }, { session });
    if (!project) throw new PortalError("Active project not found", 404);
    const at = new Date();
    const taken = { restore: ["rejected", "waiting"], ask: ["approved"] } as const;
    if (choice === "restore" || choice === "ask") {
      await store.deleteMany({ _id: { $in: items.map((item) => choiceId(projectId, item.path)) }, choice: { $in: [...taken[choice]] } }, { session });
      // Still inside a rejected folder: note that this part of it is to be asked about.
      const left = await store.find({ projectId }, { session }).toArray();
      const inside = choice === "restore" ? items.filter((item) => choiceFor(left, projectId, item.path)?.choice === "rejected") : [];
      if (inside.length) await store.insertMany(inside.map(({ path, kind }) => ({ _id: choiceId(projectId, path), projectId, path, kind, choice: "waiting" as const, by: actor.email, at })), { session });
    } else await store.bulkWrite(items.map(({ path, kind }) => ({
      updateOne: { filter: { _id: choiceId(projectId, path) }, update: { $set: { projectId, path, kind, choice, by: actor.email, at } }, upsert: true },
    })), { session });
    // A decision on a folder replaces earlier ones made inside it.
    const all = await store.find({ projectId }, { session }).toArray();
    const folders = items.filter((item) => item.kind === "folder").map((item) => `${lower(item.path)}/`);
    // Bringing a folder back leaves approvals inside it alone, and the other way round.
    const old = choice === "ask" ? [] : all.filter((entry) => (choice !== "restore" || entry.choice === "rejected") && folders.some((folder) => lower(entry.path).startsWith(folder)));
    if (old.length) await store.deleteMany({ _id: { $in: old.map((entry) => entry._id) } }, { session });
    const documents = applyToCopies(project, all.filter((entry) => !old.includes(entry)), items);
    const saved = await c.projects.updateOne({ _id: projectId, version: project.version }, {
      $set: { filesDecidedAt: at.toISOString(), ...(documents ? { documents, updatedAt: at } : {}) }, ...(documents ? { $inc: { version: 1 } } : {}),
    }, { session });
    if (!saved.matchedCount) throw new PortalError("Project changed. Try again.", 409);
  });
  // Approving a file here can settle it for the other projects too, so their counts are brought up to date.
  const project = (await c.projects.findOne({ _id: projectId }))!;
  for (const entry of await sharingProjects(project, root, index)) {
    if (!entry.filesSync) continue;
    const { files } = await reviewFiles(entry, root, index);
    await c.projects.updateOne({ _id: entry._id }, { $set: { "filesSync.waiting": files.filter((file) => file.state === "waiting").length } });
  }
}
