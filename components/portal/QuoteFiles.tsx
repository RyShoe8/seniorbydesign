"use client";
import { useEffect, useRef, useState } from "react";
import { careTypes, guessKind, guessQuote, quoteFiles } from "@/lib/portal/quotes";
import type { DisplayProject } from "./PortalWorkspace";

type QuoteFile = DisplayProject["documents"][number];
const problemText = (error: unknown) => error instanceof Error ? error.message : "Please try again";
async function post(path: string, data: Record<string, unknown>) {
  const response = await fetch(`/api/portal/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Please try again");
  return result;
}
const act = (project: DisplayProject, action: string, data: Record<string, unknown>) =>
  post("workflow", { projectId: project._id, version: project.version, eventId: crypto.randomUUID(), action, ...data });
const shortDate = (value?: string) => value ? new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "";

/** Confirms which quote a file belongs to, then sends it. */
export function SendQuote({ project, file, onSent, onClose }: { project: DisplayProject; file: QuoteFile; onSent: (message: string) => Promise<void>; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [guess] = useState(() => guessQuote(file.name, project));
  const [quote, setQuote] = useState(guess.quote), [code, setCode] = useState<string>(guess.code);
  const [picked, setPicked] = useState<"budget" | "final" | "">("");
  const kind = picked || guessKind(project, quote.trim());
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal(); }, []);
  const existing = project.scopes.find(scope => scope.quote === quote.trim());
  const replaces = existing?.revisionConfirmed ? existing : undefined;
  return <dialog ref={dialog} className="portal-project-dialog portal-ask" aria-labelledby="send-quote-title" onClose={onClose} onCancel={event => { if (busy) event.preventDefault(); }}>
    <form className="portal-project-dialog-body" onSubmit={async event => {
      event.preventDefault();
      const note = String(new FormData(event.currentTarget).get("note") || "");
      setBusy(true); setProblem("");
      try {
        const { emailed } = await act(project, "send-quote", { documentId: file.id, quote: quote.trim(), code, kind, note });
        await onSent(emailed ? `Quote ${quote.trim()} sent. ${emailed === 1 ? "1 client was" : `${emailed} clients were`} emailed.` : `Quote ${quote.trim()} is in the client's portal, but no client was emailed. Check who can approve quotes under People & history.`);
        dialog.current?.close();
      } catch (error) { setProblem(problemText(error)); setBusy(false); }
    }}>
      <h2 id="send-quote-title">Send quote to client</h2>
      <p>{file.name}</p>
      <fieldset className="portal-quote-kind"><legend>What are you sending?</legend>
        {([["budget", "First budget", "Approving it leads to the presentation."], ["final", "Final quote", "Approving it leads to the contract and deposit."]] as const).map(([value, label, hint]) =>
          <label key={value}><input type="radio" name="kind" value={value} required checked={kind === value} onChange={() => setPicked(value)} /><span><strong>{label}</strong>{hint}</span></label>)}
      </fieldset>
      <label>Quote number<input value={quote} onChange={event => { setQuote(event.target.value); const match = project.scopes.find(scope => scope.quote === event.target.value.trim()); if (match) setCode(match.code); else if (!careTypes.some(type => type.code === code)) setCode("ALL"); }} required maxLength={100} autoComplete="off" /></label>
      <label>What it covers<select value={code} onChange={event => setCode(event.target.value)}>{[...(existing && !careTypes.some(type => type.code === existing.code) ? [existing] : []), ...careTypes].map(type => <option key={type.code} value={type.code}>{type.label}</option>)}</select></label>
      <label>Message to the client (optional)<textarea name="note" rows={2} maxLength={2000} /></label>
      {replaces && <p className="portal-quote-notice">{replaces.kind === "budget" && kind === "final" ? `The client ${replaces.approval === "Approved" ? "approved" : "was sent"} ${replaces.quote} as the first budget. They will now be asked for final approval.` : replaces.approval === "Approved" ? `The client already approved quote ${replaces.quote}. Sending this file replaces it, and they will need to approve it again.` : `This replaces revision ${replaces.revision} of quote ${replaces.quote}.`}</p>}
      {problem && <p role="alert" className="portal-alert">{problem}</p>}
      <div className="portal-dialog-footer"><button type="button" className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button><button disabled={busy}>{busy ? "Sending…" : "Send to client"}</button></div>
    </form>
  </dialog>;
}

/** Staff only: every quote file found for the project that has not been sent, with upload, send and skip. */
export default function QuoteFiles({ project, onChanged }: { project: DisplayProject; onChanged: () => Promise<void> | void }) {
  const [sending, setSending] = useState<QuoteFile | null>(null);
  const [working, setWorking] = useState(""), [message, setMessage] = useState(""), [problem, setProblem] = useState("");
  const { ready, removed, unsaved } = quoteFiles(project);
  const run = async (label: string, work: () => Promise<string>) => {
    setWorking(label); setMessage(""); setProblem("");
    try { const done = await work(); await onChanged(); setMessage(done); }
    catch (error) { setProblem(problemText(error)); }
    finally { setWorking(""); }
  };
  const upload = (file: File) => run("Uploading…", async () => {
    if (!/\.(pdf|docx?|xlsx?)$/i.test(file.name)) throw new Error("Upload the quote as a PDF, Word or Excel file");
    if (file.size > 50 * 1024 * 1024) throw new Error("Choose a file no larger than 50 MB");
    const { upload: send } = await import("@vercel/blob/client");
    const { pathname } = await send(`portal-photo-uploads/${crypto.randomUUID()}`, file, { access: "private", handleUploadUrl: "/api/portal/photos/upload", contentType: "application/octet-stream" });
    const { savedToSharePoint, problem: reason } = await post("quotes", { action: "upload", projectId: project._id, pathname, name: file.name });
    return savedToSharePoint ? `${file.name} was added and saved to SharePoint.` : `${file.name} was added here, but not to SharePoint. ${reason}`;
  });
  const saveButton = (file: QuoteFile) => file.sharepointPending && <button type="button" className="secondary" disabled={!!working} onClick={() => run("Saving…", async () => { await post("quotes", { action: "save-to-sharepoint", projectId: project._id, documentId: file.id }); return `${file.name} was saved to SharePoint.`; })}>Save to SharePoint<span className="portal-sr-only"> {file.name}</span></button>;
  const row = (file: QuoteFile) => <li className="portal-file-card" key={file.id}>
    <div className="portal-file-card-copy" tabIndex={0} data-source={file.sharepointPending ? "Portal: Uploaded here. Not saved to SharePoint yet." : file.sourceLocation ? `SharePoint: ${file.sourceLocation}` : "Portal: No SharePoint source path is recorded for this file."}>
      <a className="portal-quote-file" href={`/api/portal/documents?project=${encodeURIComponent(project._id)}&document=${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer">{file.name}<span className="portal-sr-only"> (opens in a new tab)</span></a>
      <span>{file.sharepointPending ? "Not in SharePoint yet" : [file.sourceModified && `Updated ${shortDate(file.sourceModified)}`, (file.revision || 1) > 1 && `Version ${file.revision}`].filter(Boolean).join(" · ") || "Quote file"}</span>
    </div>
    <div className="portal-file-card-actions">
      {saveButton(file)}
      {file.removed
        ? <button type="button" className="secondary" disabled={!!working} onClick={() => run("Working…", async () => { await act(project, "restore-quote-file", { documentId: file.id }); return `${file.name} is back on the list.`; })}>Put back<span className="portal-sr-only"> {file.name}</span></button>
        : <>
          <button type="button" className="portal-text-button" disabled={!!working} onClick={() => run("Working…", async () => { await act(project, "remove-quote-file", { documentId: file.id }); return `${file.name} was skipped. Nothing was sent, and the file is still in SharePoint.`.replace(file.sharepointPending ? ", and the file is still in SharePoint" : "", ""); })}>Skip<span className="portal-sr-only"> {file.name}</span></button>
          <button type="button" disabled={!!working} onClick={() => setSending(file)}>Send to client<span className="portal-sr-only">: {file.name}</span></button>
        </>}
    </div>
  </li>;
  return <section className="portal-quote-files" aria-labelledby="quote-files-title">
    <div className="portal-section-title">
      <div><h3 id="quote-files-title">Quote files</h3><p>Quotes arrive automatically with this project&apos;s other SharePoint files, or you can upload one. Clients can&apos;t see them until you send them.</p></div>
      <div className="portal-actions">
        <label className="portal-quote-upload" aria-disabled={!!working}>Upload quote<input type="file" accept=".pdf,.doc,.docx,.xls,.xlsx" disabled={!!working} onChange={event => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void upload(file); }} /></label>
      </div>
    </div>
    {working && <p role="status" className="portal-muted">{working}</p>}
    {message && <p role="status" className="portal-alert">{message}</p>}
    {problem && <p role="alert" className="portal-alert">{problem}</p>}
    {project.filesSync?.error && !problem && <p className="portal-quote-notice">{project.filesSync.error}</p>}
    {!!project.filesSync?.waiting && <p className="portal-quote-notice">{project.filesSync.waiting === 1 ? "1 file is" : `${project.filesSync.waiting} files are`} waiting for approval, because this project shares its SharePoint folder. Approve the ones for this project under Files.</p>}
    {ready.length ? <ul className="portal-file-list">{ready.map(row)}</ul> : <div className="portal-files-empty"><strong>No quote files waiting to be sent</strong><p>Save the quote in the project&apos;s SharePoint folder with &quot;Quote&quot; in its name and it will appear here in a minute or two, or upload it now.</p></div>}
    {removed.length > 0 && <details className="portal-file-history"><summary>Skipped files ({removed.length})</summary><ul className="portal-file-list">{removed.map(row)}</ul></details>}
    {unsaved.length > 0 && <div className="portal-quote-unsaved"><h4>Sent quotes not in SharePoint yet</h4><ul className="portal-file-list">{unsaved.map(file => <li className="portal-file-card" key={file.id}>
      <div className="portal-file-card-copy"><a className="portal-quote-file" href={`/api/portal/documents?project=${encodeURIComponent(project._id)}&document=${encodeURIComponent(file.id)}`} target="_blank" rel="noopener noreferrer">{file.name}<span className="portal-sr-only"> (opens in a new tab)</span></a><span>Saving it to SharePoint doesn&apos;t change what the client sees.</span></div>
      <div className="portal-file-card-actions">{saveButton(file)}</div>
    </li>)}</ul></div>}
    {sending && <SendQuote key={sending.id} project={project} file={sending} onClose={() => setSending(null)} onSent={async text => { await onChanged(); setMessage(text); setProblem(""); }} />}
  </section>;
}
