import { randomUUID } from "crypto";
import { hash, PortalError } from "../portal/policy";
import type { PortalDocument } from "../portal/types";
import { documentFamily, revisionNumber } from "./match";

export const SOURCE_ROOT = "/sites/SBDFiles/Shared Documents/Comm - Remodels";
export const SOURCE_HOST = "seniorbydesign.sharepoint.com";
export const fileCategories = ["Presentations", "Documents", "Quotes", "Contracts"] as const;
export type FileCategory = typeof fileCategories[number];

/** Accept a library-view URL or a direct path, never a sharing link that grants access. */
export function sourcePath(value: string) {
  let url: URL;
  try { url = new URL(value); } catch { throw new PortalError("Enter a SharePoint file or folder link"); }
  if (url.protocol !== "https:" || url.hostname !== SOURCE_HOST || url.port || url.username || url.password)
    throw new PortalError("Use the Senior By Design SharePoint site");
  const path = url.searchParams.get("id") || decodeURIComponent(url.pathname);
  if (path.split("/").some(part => part === ".." || part === ".") || /[\\\x00-\x1f]/.test(path) ||
      !(path === SOURCE_ROOT || path.startsWith(`${SOURCE_ROOT}/`)))
    throw new PortalError("Choose a file or folder inside Comm - Remodels");
  return path;
}
export function sourceUrl(path: string) {
  return `https://${SOURCE_HOST}${path.split("/").map(encodeURIComponent).join("/")}`;
}
export function classifyFile(name: string, path = ""): { category: FileCategory | ""; reason: string } {
  const words = `${path}/${name}`.toLowerCase();
  if (/(budget|costing|margin|internal|working|draft|vendor|purchase.order|archive|completed remodels)/i.test(words))
    return { category: "", reason: "Working, financial, vendor, or archived file" };
  const labels = words.replace(/_/g, " ");
  if (/\b(invoice[s]?|billing|payroll|banking|payment[s]?|receipt[s]?|statement[s]?|financial[s]?)\b/i.test(labels))
    return { category: "", reason: "Financial file" };
  if (/\b(quotes?|proposals?)\b/.test(labels)) return { category: "Quotes", reason: "Quote or proposal" };
  if (/\b(contracts?|agree?ments?|ageements?)\b/.test(labels)) return { category: "Contracts", reason: "Contract or agreement" };
  if (/\b(presentations?|presenations?|finish boards?|ff&?e boards?)\b/.test(labels) || /\.(pptx?|ppsx?)$/i.test(name))
    return { category: "Presentations", reason: "Presentation name or file type" };
  // "Crossing Communities FFE.pdf" is the FF&E presentation; quotes and contracts naming FFE were caught above.
  if (/\bff&?e\b/.test(name.toLowerCase())) return { category: "Presentations", reason: "FF&E file" };
  if (/\b(floor[ -]?plans?|drawings?|specifications?|flooring|paint schedule)\b/i.test(words)) return { category: "Documents", reason: "Project drawing or specification" };
  // SBD keeps files meant for the client in a "Share External" folder.
  if (/\/share(d)? external\//i.test(words)) return { category: "Documents", reason: "In the Share External folder" };
  return { category: "", reason: "Unclassified file" };
}
export function importedFile(input: Record<string, unknown>): PortalDocument {
  const path = sourcePath(String(input.url || ""));
  if (!/\.(pdf|pptx?|ppsx?|docx?|xlsx?|csv|txt|png|jpe?g|webp)$/i.test(path))
    throw new PortalError("Choose a supported document, presentation, or image file");
  const name = String(input.name || path.split("/").pop()).trim();
  if (!name || name.length > 300) throw new PortalError("File name must be 1–300 characters");
  const category = String(input.category || "") as FileCategory;
  if (!fileCategories.includes(category)) throw new PortalError(`Choose a category for ${name}`);
  const url = sourceUrl(path);
  // Files read from a project folder are grouped by document, so "REV 2" follows "REV 1" whatever the file is called.
  const family = typeof input.family === "string" && input.family ? input.family : "";
  return {
    ...(input.hidden === true ? { hidden: true } : {}),
    ...(input.sharepointPending === true ? { sharepointPending: true } : {}),
    id: randomUUID(), sourceKey: family ? hash(`family:${family}`) : hash(url), name, url, category, historical: false,
    ...(typeof input.sourceModified === "string" ? { sourceModified: input.sourceModified } : {}),
    ...(typeof input.sourceRev === "number" ? { sourceRev: input.sourceRev } : {}),
  };
}

/** Older documents were saved as typed or pasted links, so compare where they point, not how they were written. */
export function sameAddress(existing: string, incoming: string) {
  if (existing === incoming) return true;
  try { return sourceUrl(sourcePath(existing)) === incoming; } catch { return false; }
}

/** Every version of a document: the same source file, address or SharePoint item. */
export function versionsOf(documents: PortalDocument[], document: PortalDocument) {
  return documents.filter(doc => doc.id === document.id ||
    (document.sourceKey !== undefined && doc.sourceKey === document.sourceKey) ||
    sameAddress(doc.url, document.url) ||
    (document.sourceItemId !== undefined && doc.sourceItemId === document.sourceItemId));
}

/** Each revision refers to immutable bytes. Current duplicates do not create a revision. */
export function mergeFiles(existing: PortalDocument[], incoming: PortalDocument[]) {
  const documents = existing.map(document => ({ ...document }));
  let added = 0;
  for (const file of incoming) {
    if (!file.storageId || !file.contentHash) throw new PortalError("A saved file snapshot is required");
    const family = documents.filter(doc => doc.sourceKey === file.sourceKey || sameAddress(doc.url, file.url) ||
      (file.sourceItemId && doc.sourceItemId === file.sourceItemId));
    const current = family.filter(doc => !doc.historical);
    const prior = current[0];
    // Staff may have shared the file during sync, or the source may have moved.
    if (file.hidden && current.some(doc => !doc.hidden)) {
      // A changed quote waits beside the one the client has until SBD sends it. Other shared files are left as they are.
      if (file.category !== "Quotes" || family.some(doc => doc.contentHash && doc.contentHash === file.contentHash)) continue;
      for (const doc of current) if (doc.hidden) doc.historical = true;
      documents.push({ ...file, revision: Math.max(...family.map(doc => doc.revision || 1)) + 1 }); added++;
      continue;
    }
    if (prior) {
      if (current.some(doc => doc.category !== file.category))
        throw new PortalError(`${file.name} is already registered in ${prior.category}; keep the category when adding a revision`, 409);
      // The same bytes again (for example the same file in two folders) is not a new version.
      if (family.some(doc => doc.contentHash && doc.contentHash === file.contentHash)) continue;
      for (const doc of current) doc.historical = true;
    }
    // A newer version of a document hidden from clients stays hidden until SBD shows it.
    const hidden = family.some(doc => doc.hidden) || undefined;
    documents.push({ ...file, ...(hidden ? { hidden } : {}), revision: Math.max(0, ...family.map(doc => doc.revision || 1)) + 1 }); added++;
  }
  return { documents, added };
}

export interface ScannedFile { name: string; url: string; category: string; reason: string; eTag?: string; size?: number; modified?: string }
const CLIENT_VISIBLE: readonly string[] = ["Presentations", "Documents"];

/** Orders versions: the revision number in the name first, then when the file was last changed. */
const rank = (rev: number | null | undefined, modified: string | undefined) => [rev ?? -1, modified || ""] as const;
const newer = (a: readonly [number, string], b: readonly [number, string]) => a[0] !== b[0] ? a[0] > b[0] : a[1] > b[1];

/** Whether `a` is a later version than `b`, by the same rule that orders versions when files are added. */
export const newerFile = (a: ScannedFile, b: ScannedFile) => newer(rank(revisionNumber(a.name), a.modified), rank(revisionNumber(b.name), b.modified));

/** Whether a document already in a project is a later version than a file, by the same rule. */
export const newerVersion = (doc: { name: string; rev?: number; modified?: string }, file: ScannedFile) =>
  newer(rank(doc.rev ?? revisionNumber(doc.name), doc.modified), rank(revisionNumber(file.name), file.modified));

/** Save versions oldest first. Keep private sources separate even when their filenames match. */
export function planFiles(documents: PortalDocument[], scanned: ScannedFile[]) {
  const ingest: (ScannedFile & { hidden: boolean; replacesId?: string; family: string; sourceRev?: number })[] = [];
  let unchanged = 0;
  for (const file of scanned) {
    const hidden = !CLIENT_VISIBLE.includes(file.category);
    const category = file.category || "Documents";
    const family = hidden ? "private:" + file.url : documentFamily(file.name);
    const familyKey = hash(`family:${family}`);
    // The newest copy of this file. A quote replaced by a later one keeps its record, so it isn't brought in again.
    const copies = documents.filter(doc => (!doc.historical || category === "Quotes") && sameAddress(doc.url, file.url));
    const sameFile = copies.find(doc => doc.sourceETag && doc.sourceETag === file.eTag) || copies.at(-1);
    const current = sameFile || documents.find(doc => !doc.historical && doc.sourceKey === familyKey);
    // Never replace a shared quote, contract or manually shared private file during sync.
    if (current && (current.category !== category || (hidden && !current.hidden && !(category === "Quotes" && current.sourceETag)))) continue;
    if (sameFile?.storageId && sameFile.sourceETag && sameFile.sourceETag === file.eTag) { unchanged++; continue; }
    const rev = revisionNumber(file.name);
    // An older revision of a document already here adds nothing for the client.
    if (current && !sameFile && current.storageId && !newer(rank(rev, file.modified), rank(current.sourceRev, current.sourceModified))) { unchanged++; continue; }
    ingest.push({ ...file, category, hidden, family, ...(rev !== null ? { sourceRev: rev } : {}), ...(current ? { replacesId: current.id } : {}) });
  }
  // Quotes come first, so they are never left waiting behind a long list of other files.
  ingest.sort((a, b) => Number(b.category === "Quotes") - Number(a.category === "Quotes") || a.family.localeCompare(b.family) || (newer(rank(a.sourceRev, a.modified), rank(b.sourceRev, b.modified)) ? 1 : -1));
  return { ingest, unchanged };
}
