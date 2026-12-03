"use client";
import { useEffect, useRef, useState } from "react";
import type { DisplayProject } from "./PortalWorkspace";

type Candidate = { name: string; url: string; category: string; reason: string };
const categories = ["Presentations", "Documents", "Quotes", "Contracts"];
export default function FileIngest({ project, onChanged, presentation = false }: { project: DisplayProject; onChanged: () => Promise<void>; presentation?: boolean }) {
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [adding, setAdding] = useState(false);
  const [files, setFiles] = useState<Candidate[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [picked, setPicked] = useState<Candidate | null>(null);
  useEffect(() => { fetch("/api/portal/files").then(r => r.json()).then(data => setConfigured(data.configured === true)).catch(() => setConfigured(false)); }, []);
  const sourceInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (adding) sourceInput.current?.focus(); }, [adding, picked]);
  const sync = project.filesSync;
  const check = async () => {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/portal/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sync", projectId: project._id }) });
      const result = await response.json(); if (!response.ok) throw new Error(result.error);
      setMessage(result.error || `Checked. ${result.added} file${result.added === 1 ? "" : "s"} saved${result.review ? `, ${result.review} waiting for review` : ""}${result.more ? ". More files remain; they will be picked up on the next check" : ""}.`);
      await onChanged();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Check failed"); }
    finally { setBusy(false); }
  };
  const pending = (sync?.pending || []).filter(file => presentation ? file.category === "Presentations" || !file.category : file.category !== "Presentations");
  const choose = (file: Candidate) => { setPicked(file); setAdding(true); };
  return <div className="portal-file-tools">
    <div className="portal-file-toolbar">
      <div tabIndex={0} data-source="SharePoint: Connection state and the last file-sync check, recorded by the portal."><strong>{configured === null ? "Checking SharePoint…" : configured ? "SharePoint connected" : "Manual import available"}</strong>
        <small>{sync ? `Last checked ${new Date(sync.at).toLocaleString()}` : "No sync recorded yet"}</small>
      </div>
      <div className="portal-actions">
        {configured && <button type="button" className="secondary" disabled={busy} onClick={check}>{busy ? "Working…" : "Check for updates"}</button>}
        <button type="button" disabled={busy || configured === null} aria-expanded={adding} onClick={() => { setPicked(null); setAdding(!adding); }}>{adding ? "Close" : presentation ? "Add presentation" : "Add file"}</button>
      </div>
    </div>
    {message && <p role="status" className="portal-alert">{message}</p>}
    {sync?.error && <p role="alert" className="portal-alert">{sync.error}</p>}
    {pending.length > 0 && <details className="portal-file-review">
      <summary>{pending.length} files need review</summary>
      <p>Check the file and category before making it available to this project&apos;s clients.</p>
      <ul>{pending.map(file => <li key={file.url}><div><strong>{file.name}</strong><small>{file.reason}</small></div><button type="button" className="secondary" disabled={busy} onClick={() => choose(file)}>Review file</button></li>)}</ul>
    </details>}
    {adding && <section className="portal-file-editor" aria-label={presentation ? "Add presentation" : "Add file"}>
    <h3>{picked ? "Review file" : presentation ? "Add a presentation" : "Add a file"}</h3>
    <p>Save a new file or a new version. Earlier versions remain available.</p>
    <form key={picked?.url || "manual"} className="portal-request-form" onSubmit={async event => {
      event.preventDefault(); const form = event.currentTarget; const data = new FormData(form);
      data.set("action", "publish"); data.set("projectId", project._id); data.set("version", String(project.version));
      setBusy(true); setMessage("");
      try {
        const uploaded = data.get("file");
        const hasUpload = uploaded instanceof File && uploaded.size > 0;
        if (!configured && !hasUpload) throw new Error("Select the downloaded source file");
        const response = await fetch("/api/portal/files", hasUpload ? { method: "POST", body: data } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(data)) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error);
        setMessage(result.added ? "File version saved. Earlier versions are preserved." : "This version is already in the portal; no duplicate added.");
        form.reset(); setPicked(null); setAdding(false); await onChanged();
      } catch (error) { setMessage(error instanceof Error ? error.message : "Import failed"); }
      finally { setBusy(false); }
    }}>
      <label data-source="SharePoint: The source file URL, not a Smartsheet column.">SharePoint file link<input ref={sourceInput} name="url" type="url" defaultValue={picked?.url || ""} required /></label>
      <input name="name" type="hidden" value={picked?.name || ""} />
      {presentation && (!picked || picked.category === "Presentations") ? <input type="hidden" name="category" value="Presentations" /> : <label data-source="Portal: File category, suggested from its filename and confirmed during review.">Category<select name="category" defaultValue={picked ? picked.category : "Documents"} required><option value="">Choose a category</option>{categories.map(category => <option key={category}>{category}</option>)}</select></label>}
      <label data-source="Portal: Links the imported file to an existing document’s version history.">This file is<select name="replacesId"><option value="">A new file (existing source files are matched automatically)</option>{project.documents.filter(file => !file.historical && (presentation ? file.category === "Presentations" : true)).map(file => <option key={file.id} value={file.id}>New version of {file.name}{file.revision ? ` — version ${file.revision}` : ""}</option>)}</select></label>
      <p className="portal-muted">For a renamed revision, choose the previous file above to keep its history together.</p>
      {!configured && <><label>Downloaded file<input name="file" type="file" required accept=".pdf,.ppt,.pptx,.pps,.ppsx,.doc,.docx,.xls,.xlsx,.csv,.txt,.png,.jpg,.jpeg,.webp" /></label><small>Maximum upload: 4 MB.</small></>}
      <div className="portal-actions"><button disabled={busy}>{busy ? "Saving…" : picked ? "Publish file" : presentation ? "Save presentation" : "Save file"}</button><button type="button" className="secondary" disabled={busy} onClick={() => { setAdding(false); setPicked(null); }}>Cancel</button></div>
    </form>
    </section>}
    <details className="portal-file-settings"><summary>SharePoint folder &amp; import options</summary>
      {project.filesFolder && <p><a className="portal-link" href={project.filesFolder} target="_blank" rel="noopener noreferrer">Open project folder ↗</a></p>}
      <p className="portal-muted">Presentations and project documents sync automatically. Files needing a decision appear under review. New versions preserve the earlier files.</p>
    {configured ? <form onSubmit={async event => {
      event.preventDefault(); const folder = new FormData(event.currentTarget).get("folder");
      setBusy(true); setMessage("");
      try {
        const response = await fetch("/api/portal/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "scan", projectId: project._id, folder }) });
        const result = await response.json(); if (!response.ok) throw new Error(result.error);
        setFiles(result.files); setMessage(`${result.files.length} files found. Choose the files that belong to this project.`);
      } catch (error) { setMessage(error instanceof Error ? error.message : "Scan failed"); }
      finally { setBusy(false); }
    }}>
      <label data-source="SharePoint: Folder to scan. The project folder can be supplied by Smartsheet’s Portal Files Folder column or matched automatically.">Project folder in Comm - Remodels<input type="url" name="folder" required /></label>
      <button disabled={busy}>Scan SharePoint folder</button>
    </form> : <p className="portal-muted">SharePoint scanning is not connected. Use the add button above to upload a downloaded file.</p>}
    {files.length > 0 && <ul>{files.map(file => <li key={file.url}><button className="portal-text-button" onClick={() => choose(file)}>{file.name}</button> — {file.category || "Needs review"}<small>{file.reason}</small></li>)}</ul>}
    </details>
  </div>;
}
