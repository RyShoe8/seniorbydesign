// What clients may see of a project's files and history. Staff see everything.
import { PortalError } from "./policy";
import type { PortalDocument, Project, WorkflowEvent } from "./types";
import { versionsOf } from "../sharepoint/files";

/** Documents a viewer may see: clients never receive hidden ones. */
export function visibleDocuments(documents: PortalDocument[], staff: boolean) {
  return staff ? documents : documents.filter((doc) => !doc.hidden);
}

const SAVED = /^Saved (.+) as version \d+$/;
/** History entries a viewer may see: clients don't see entries about hidden documents, or the hiding itself. */
export function visibleEvents<E extends Pick<WorkflowEvent, "action" | "note"> & { document?: { id: string } }>(
  events: E[],
  documents: PortalDocument[],
  staff: boolean,
) {
  if (staff) return events;
  const hidden = documents.filter((doc) => doc.hidden);
  const ids = new Set(hidden.map((doc) => doc.id));
  const names = new Set(hidden.map((doc) => doc.name));
  return events.filter((event) => {
    if (["document-hidden", "document-shown", "remove-quote-file", "restore-quote-file", "warehouse-updated"].includes(event.action)) return false;
    // Sync and import entries list internal field names, not anything a client can use.
    if (event.action === "smartsheet-sync" || event.action === "quickbooks-sync" || event.action === "import" || event.action === "import-rollback") return false;
    // Photo edits can name a space the client can't see yet.
    if (event.action === "space-saved" || event.action === "space-removed") return false;
    if (event.document && ids.has(event.document.id)) return false;
    const saved = event.action === "files-imported" ? SAVED.exec(event.note || "") : null;
    return !(saved && names.has(saved[1]));
  });
}

/** Hides or shows a document and all its versions. Returns the history note. */
export function setDocumentHidden(project: Pick<Project, "documents" | "scopes">, documentId: string, hidden: boolean) {
  const target = project.documents.find((doc) => doc.id === documentId);
  if (!target) throw new PortalError("Document not found", 404);
  const versions = versionsOf(project.documents, target);
  if (hidden) {
    const ids = new Set(versions.map((doc) => doc.id));
    const waiting = project.scopes.find((scope) => scope.documentId && ids.has(scope.documentId) && scope.approval === "Needs Approval");
    if (waiting)
      throw new PortalError(`Quote ${waiting.quote} is waiting for client approval with this document. Reopen or replace the quote before hiding it.`);
  }
  for (const doc of versions) {
    if (hidden) doc.hidden = true;
    else delete doc.hidden;
  }
  return `${hidden ? "Hid" : "Showed"} ${target.name} ${hidden ? "from" : "to"} clients`;
}
