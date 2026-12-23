"use client";
import { useState } from "react";
import FileIngest from "./FileIngest";
import { StatusBadge, type DisplayProject } from "./PortalWorkspace";

export default function ProjectFiles({ project, presentation, admin, staff = admin, tools = true, onChanged }: {
  project: DisplayProject; presentation: boolean; admin: boolean; staff?: boolean; /** The Files tab shows one set of tools for both lists. */ tools?: boolean; onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(""), [problem, setProblem] = useState("");
  // Hiding covers every version of the file; clients don't receive it at all.
  async function setHidden(file: DisplayProject["documents"][number], hidden: boolean) {
    setBusy(file.id); setProblem("");
    try {
      const response = await fetch("/api/portal/manage-project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "document-visibility", id: project._id, version: project.version, documentId: file.id, hidden }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Please try again");
      await onChanged();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Please try again");
    } finally { setBusy(""); }
  }
  // Takes back an approval in a shared folder. The file moves to Rejected files, where it can be brought back.
  async function reject(file: DisplayProject["documents"][number]) {
    setBusy(file.id); setProblem("");
    try {
      const response = await fetch("/api/portal/shared-files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ projectId: project._id, choice: "rejected", files: [file.sourceLocation] }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Please try again");
      await onChanged();
    } catch (error) { setProblem(error instanceof Error ? error.message : "Please try again"); }
    finally { setBusy(""); }
  }
  const relevant = project.documents.filter(file => !(file.removed && file.category !== "Quotes")).filter(file => presentation ? file.category === "Presentations" : file.category !== "Presentations");
  const current = relevant.filter(file => !file.historical);
  const history = relevant.filter(file => file.historical);
  const row = (file: typeof relevant[number], earlier = false) => <li className="portal-file-card" key={file.id}>
    <div className="portal-file-card-copy" tabIndex={0} data-source={staff ? file.sourceLocation ? `SharePoint: ${file.sourceLocation}. This portal version is a saved copy from the last import; the source may have changed since then.` : "Portal: No SharePoint source path is recorded for this file." : undefined}><strong>{file.name}</strong><span>
      {!presentation && `${file.category} · `}{file.revision ? `Version ${file.revision}` : "Linked file"}
      {file.ingestedAt && ` · ${new Date(file.ingestedAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`}
    </span></div>
    <div className="portal-file-card-actions">
      {staff && file.hidden && <span className="portal-file-hidden" title="Clients can't see this document or its earlier versions">Hidden from clients</span>}
      {staff && !earlier && <button type="button" className="secondary" disabled={busy !== ""} onClick={() => setHidden(file, !file.hidden)} aria-label={`${file.hidden ? "Show" : "Hide"} ${file.name} ${file.hidden ? "to" : "from"} clients`}>{busy === file.id ? "Saving…" : file.hidden ? "Show to clients" : "Hide from clients"}</button>}
      {staff && !earlier && !file.removed && project.filesSync?.shared && file.sourceLocation && <button type="button" className="secondary" disabled={busy !== ""} onClick={() => reject(file)} title="Takes this file out of the project. You can bring it back from Rejected files.">Reject<span className="portal-sr-only"> {file.name}</span></button>}
      <a className="portal-link secondary" href={`/api/portal/documents?project=${project._id}&document=${file.id}`} target="_blank" rel="noopener noreferrer" aria-label={`Open ${file.name}${file.revision ? ` version ${file.revision}` : ""}`}>{earlier ? "Open version" : "Open"} ↗</a>
    </div>
  </li>;
  return <section className="portal-panel portal-project-files" id={presentation ? "presentation" : "documents"}>
    <header className="portal-files-heading"><div><h2>{presentation ? "Presentations" : "Documents"}</h2><p>{presentation ? staff ? "Current presentations. Clients see every one not marked hidden." : "Current presentations shared with this project's clients." : staff ? "Current documents. Clients see every one not marked hidden." : "Current documents shared with this project's clients."}</p></div>
      {presentation && project.request?.presentation && <div className="portal-presentation-status" tabIndex={0} data-source="Portal: Presentation status is maintained by SBD in the portal; it has no Smartsheet column mapping."><small>Presentation status</small><StatusBadge value={project.request!.presentation!} /></div>}
    </header>
    {problem && <p role="alert" className="portal-alert">{problem}</p>}
    {current.length ? <ul className="portal-file-list" aria-label={presentation ? "Current presentations" : "Current documents"}>{current.map(file => row(file))}</ul> : <div className="portal-files-empty"><strong>{presentation ? "No presentations published yet" : "No documents published yet"}</strong><p>{admin ? `${project.filesSync?.waiting ? "Files arrive once they are approved above." : "Files from SharePoint arrive automatically."} You can also add one ${tools ? "below" : "at the end of this page"}.` : "Your SBD team will share files here when they are ready."}</p></div>}
    {admin && tools && <FileIngest key={`${project._id}-${presentation}`} project={project} presentation={presentation} onChanged={onChanged} />}
    {history.length > 0 && <details className="portal-file-history"><summary>Earlier versions ({history.length})</summary><ul className="portal-file-list">{history.map(file => row(file, true))}</ul></details>}
  </section>;
}
