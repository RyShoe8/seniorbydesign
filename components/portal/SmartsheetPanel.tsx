"use client";
import { useCallback, useEffect, useState } from "react";

import { ask } from "./Ask";
import SharePointMapping from "./SharePointMapping";
import { useSourceHints } from "./useSourceHints";

interface Change { project: string; action: string; portal: string[]; sheetCells: number; issues: string[] }
interface Status {
  configured: boolean; writesEnabled: boolean; webhookActive: boolean; lastSyncAt: string | null; lastError: string;
  issues: { rowId: number; project: string; messages: string[] }[];
  linked?: number;
  statusChoices?: { value: string; stage: string | null; known: boolean }[];
  sheet: { name: string; rows: number } | null;
  report: {
    fields: { key: string; label: string; column: string | null; readOnly: boolean }[];
    reference: string[];
  } | null;
}
const actionLabel: Record<string, string> = { create: "New project", update: "Update", link: "Link to existing", unlink: "Unlink (row removed)", quote: "Attach to existing quote" };

export default function SmartsheetPanel({ admin, onSynced }: { admin: boolean; onSynced?: () => Promise<void> }) {
  const [sourceHints, setSourceHints] = useSourceHints();
  const [status, setStatus] = useState<Status | null>(null);
  const [plan, setPlan] = useState<Change[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch("/api/portal/smartsheet");
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    setStatus(data);
  }, []);
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, [load]);
  async function act(action: string, done: string, extra: Record<string, unknown> = {}) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/portal/smartsheet", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, ...extra }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (data.plan) setPlan(data.plan);
      // Shown at once: the reload below reads the whole sheet and can take a few seconds.
      if (typeof extra.enabled === "boolean") setStatus(current => current && { ...current, writesEnabled: extra.enabled as boolean });
      setMessage(done);
      await load();
      if (action === "sync") await onSynced?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  async function setWrites(enabled: boolean) {
    // Turning on can change the sheet at the next sync, so say so first. Turning off changes nothing there.
    if (enabled && !(await ask({
      title: "Send portal edits to Smartsheet?",
      detail: "From now on, saving a linked project updates its row on the sheet. Portal edits made while this was off are sent at the next sync, unless that cell has also changed on the sheet. Preview sync shows how many cells are waiting.",
      confirm: "Turn on",
    }))) return;
    await act("set-writes", enabled ? "Portal edits now go to the sheet." : "Portal edits now stay in the portal. Sheet changes still come in.", { enabled });
  }
  // Files also sync by themselves after each sheet change and every 30 minutes; this runs a check now.
  async function syncFiles() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/portal/files", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sync-all" }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const results: { project: string; added: number; review: number; more: boolean; error: string }[] = data.results || [];
      const added = results.reduce((total, result) => total + result.added, 0);
      const more = results.some((result) => result.more);
      const problems = results.filter((result) => result.error);
      setMessage(`Checked ${results.length} project${results.length === 1 ? "" : "s"}: ${added} file${added === 1 ? "" : "s"} saved.${more ? " More files are waiting; press again or they follow on the next automatic check." : ""}${problems.length ? ` Needs attention: ${problems.map((result) => `${result.project} (${result.error})`).join("; ")}` : ""}`);
      await onSynced?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="portal-panel portal-smartsheet">
      {message && <p className="portal-alert" role="status">{message}</p>}
      {!status && !message && <p>Checking the connection…</p>}
      {status && !status.configured && <p className="portal-alert">Smartsheet is not connected yet. Your website administrator can connect it.</p>}
      {status?.sheet && <>
        <dl className="portal-project-stats">
          <div><dt>Sheet</dt><dd>{status.sheet.name}</dd></div>
          <div><dt>Rows linked</dt><dd>{status.linked ?? 0} of {status.sheet.rows}</dd></div>
          <div><dt>Portal edits to sheet</dt><dd>{admin
            ? <label className="portal-source-toggle"><input type="checkbox" role="switch" aria-label="Portal edits to sheet" checked={status.writesEnabled} disabled={busy} onChange={event => setWrites(event.target.checked)} /> {status.writesEnabled ? "On" : "Off"}</label>
            : status.writesEnabled ? "On" : "Off"}</dd></div>
          <div><dt>Live updates</dt><dd>{status.webhookActive ? "On" : "Off"}</dd></div>
        </dl>
        <p className="portal-muted">Tick Portal Visible on a row to bring it into the portal. The sync never adds or deletes rows or columns and never blanks a cell. Removing a row only unlinks its project.{status.lastSyncAt ? ` Last synced ${new Date(status.lastSyncAt).toLocaleString()}.` : ""}</p>
        {status.lastError && <p className="portal-alert">{status.lastError}</p>}
        <div className="portal-actions">
          <button disabled={busy} onClick={() => act("preview", "Preview ready. Nothing was changed.")}>Preview sync</button>
          {admin && <button className="secondary" disabled={busy} onClick={() => act("sync", "Sync finished.")}>Sync now</button>}
          {admin && !status.webhookActive && <button className="secondary" disabled={busy} onClick={() => act("connect-webhook", "Live updates are on.")}>Turn on live updates</button>}
          {admin && <button className="secondary" disabled={busy} onClick={syncFiles}>Sync files from SharePoint</button>}
        </div>
        <p className="portal-muted">SharePoint files are also checked every 30 minutes and after sheet updates.</p>
        {plan && <>
          <h2>Preview</h2>
          {plan.length === 0 ? <p>Everything already matches.</p> : <div className="portal-tracker-scroll"><table><thead><tr><th scope="col">Project</th><th scope="col">Action</th><th scope="col">Portal fields</th><th scope="col">Sheet cells</th><th scope="col">Needs attention</th></tr></thead>
            <tbody>{plan.map((entry, index) => <tr key={index}><td>{entry.project}</td><td>{actionLabel[entry.action] || entry.action}</td><td>{entry.portal.join(", ") || "None"}</td><td>{entry.sheetCells}</td><td>{entry.issues.join("; ") || "None"}</td></tr>)}</tbody></table></div>}
        </>}
        {status.issues.length > 0 && <>
          <h2>Needs attention</h2>
          <ul>{status.issues.map((issue) => <li key={issue.rowId}><strong>{issue.project}</strong>: {issue.messages.join("; ")}</li>)}</ul>
        </>}
        {status.statusChoices && <details>
          <summary>Sheet status choices</summary>
          <p>New choices appear here automatically. Selecting one on a project row updates its displayed status; adding a dropdown choice alone does not change a project.</p>
          <ul>{status.statusChoices.map(choice => <li key={choice.value}><strong>{choice.value}</strong> — {choice.stage || (choice.known ? "Keeps the current progress stage" : "Displayed as written; progress stage needs mapping")}</li>)}</ul>
        </details>}
        {status.report && <details>
          <summary>Which fields sync</summary>
          <p>{status.writesEnabled ? "Return syncing is enabled for supported fields." : "One-way syncing is active: Smartsheet to portal. Portal edits are not sent back to the sheet."} The directions below reflect the current setting. Fields missing from this sheet do not sync.</p>
          <p className="portal-muted">Some fields support return syncing when enabled, such as project name, phase, budget and install date. Status, ownership, visibility and notes stay sheet-controlled. Combined locations, simplified project types and assigned staff contact names cannot be reliably converted back into the original sheet cells.</p>
          <div className="portal-tracker-scroll"><table><thead><tr><th scope="col">Portal field</th><th scope="col">Smartsheet column</th><th scope="col">Active direction</th></tr></thead>
            <tbody>
              {status.report.fields.map((field) => <tr key={field.key}><td>{field.label}</td><td>{field.column || "Not on this sheet"}</td><td>{!field.column ? "Not syncing" : status.writesEnabled && !field.readOnly ? "Both ways" : "Sheet to portal"}</td></tr>)}
            </tbody></table></div>
          {status.report.reference.length > 0 && <p className="portal-muted">Shown to staff on each project for reference, never changed: {status.report.reference.join(", ")}</p>}
        </details>}
      </>}
      <details>
        <summary>How SharePoint files get into a project</summary>
        <SharePointMapping />
      </details>
      <label className="portal-source-toggle"><input type="checkbox" role="switch" checked={sourceHints} onChange={event => setSourceHints(event.target.checked)} /> Show where each field comes from when I point at it</label>
    </section>
  );
}
