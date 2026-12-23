"use client";
import { pipelineGroupIndex, pipelineGroups } from "@/lib/portal/requests";
import type { ProjectRequest } from "@/lib/portal/types";
import { useCallback, useEffect, useState } from "react";

import { ask } from "./Ask";
import type { Leftover } from "@/lib/portal/leftovers";
import Leftovers from "./Leftovers";
import SharePointMapping from "./SharePointMapping";
import DataCoverage, { type Coverage } from "./DataCoverage";
import SyncResults, { type SyncResult } from "./SyncResults";
import { useSourceHints } from "./useSourceHints";

interface Status {
  configured: boolean; writesEnabled: boolean; webhookActive: boolean; lastSyncAt: string | null; lastError: string;
  issues: { rowId: number; project: string; messages: string[] }[];
  linked?: number;
  unticked?: number;
  /** Linked projects the portal hides, by name. */
  untickedNames?: string[];
  coverage?: Coverage;
  leftovers?: Leftover[];
  statusChoices?: { value: string; stage: string | null; known: boolean }[];
  sheet: { name: string; rows: number } | null;
  report: {
    fields: { key: string; label: string; column: string | null; readOnly: boolean; fromPortal?: boolean }[];
    reference: string[];
  } | null;
}

export default function SmartsheetPanel({ admin, onSynced }: { admin: boolean; onSynced?: () => Promise<void> }) {
  const [sourceHints, setSourceHints] = useSourceHints();
  const [status, setStatus] = useState<Status | null>(null);
  const [result, setResult] = useState<SyncResult | null>(null);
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
      if (data.plan) setResult(data);
      // Shown at once: the reload below reads the whole sheet and can take a few seconds.
      if (typeof extra.enabled === "boolean") setStatus(current => current && { ...current, writesEnabled: extra.enabled as boolean });
      setMessage(data.warning || done);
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
      detail: "From now on, saving a linked project updates its row on the sheet. Edits made while this was off are sent at the next update, unless that cell has also changed on the sheet. Preview changes shows how many cells are waiting.",
      confirm: "Turn on",
    }))) return;
    await act("set-writes", enabled ? "Portal edits now go to the sheet." : "Portal edits now stay in the portal. Sheet changes still come in.", { enabled });
  }
  // Files also sync by themselves after each sheet change and on a schedule; this runs a check now.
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
      setMessage(`Checked ${results.length} project${results.length === 1 ? "" : "s"}: ${added} file${added === 1 ? "" : "s"} saved.${more ? " More files are waiting and will follow on the next check." : ""}${problems.length ? ` Needs attention: ${problems.map((result) => `${result.project} (${result.error})`).join("; ")}` : ""}`);
      await onSynced?.();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Please try again.");
    } finally {
      setBusy(false);
    }
  }
  const direction = (field: { column: string | null; readOnly: boolean; fromPortal?: boolean }) => !field.column ? "Not updated: this column is not on the sheet" : status?.writesEnabled && field.fromPortal ? "Set in Smartsheet at first, then changed on the Organizations page" : status?.writesEnabled && !field.readOnly ? "Both ways" : "Smartsheet to portal";
  return (
    <div className="portal-smartsheet">
      {message && <p className="portal-alert" role="status">{message}</p>}
      {!status && !message && <p>Checking the connection…</p>}
      {status && !status.configured && <p className="portal-alert">Smartsheet is not connected yet. Your website administrator can connect it.</p>}
      {status?.coverage && <DataCoverage coverage={status.coverage} />}
      {status?.sheet && <section className="portal-panel" aria-labelledby="sync-title">
        <h2 id="sync-title">Smartsheet updates</h2>
        <p>The portal shows only projects with <strong>Portal Visible</strong> ticked in the {status.sheet.name} sheet. Untick a row to hide its project from staff and clients. Nothing is deleted.</p>
        <dl className="portal-project-stats">
          <div><dt>Last updated</dt><dd>{status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Not yet"}</dd></div>
          <div><dt>Ticked rows in the portal</dt><dd>{status.linked ?? 0} of {status.sheet.rows}</dd></div>
          <div><dt>Hidden from the portal</dt><dd>{status.unticked ?? 0}<small>Linked rows that are not ticked</small></dd></div>
          <div><dt>Automatic updates</dt><dd>{status.webhookActive ? "On" : "Off"}<small>{status.webhookActive ? "Runs when the sheet changes" : "Update by hand below"}</small></dd></div>
          <div><dt>Send portal edits to the sheet</dt><dd>{admin
            ? <label className="portal-source-toggle"><input type="checkbox" role="switch" aria-label="Send portal edits to the sheet" checked={status.writesEnabled} disabled={busy} onChange={event => setWrites(event.target.checked)} /> {status.writesEnabled ? "On" : "Off"}</label>
            : status.writesEnabled ? "On" : "Off"}</dd></div>
        </dl>
        {status.lastError && <p className="portal-alert">The last update had a problem: {status.lastError}</p>}
        <div className="portal-actions">
          {admin && <button disabled={busy} onClick={() => act("sync", "")}>Update now</button>}
          <button className={admin ? "secondary" : undefined} disabled={busy} onClick={() => act("preview", "")}>Preview changes</button>
          {admin && <button className="secondary" disabled={busy} onClick={syncFiles}>Get SharePoint files now</button>}
          {admin && !status.webhookActive && <button className="secondary" disabled={busy} onClick={() => act("connect-webhook", "Automatic updates are on.")}>Turn on automatic updates</button>}
        </div>
        <p className="portal-muted">Preview changes shows what an update would do without changing anything. SharePoint files are also checked every minute, and after sheet updates.</p>
        {result && <SyncResults result={result} />}
        {!result && status.issues.length > 0 && <>
          <h3>Needs attention</h3>
          <p className="portal-muted">Found by the last update{status.lastSyncAt ? `, ${new Date(status.lastSyncAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : ""}. {admin ? "Choose Update now to check again." : "An SBD administrator can choose Update now to check again."}</p>
          <ul>{status.issues.map((issue) => <li key={issue.rowId}><strong>{issue.project}</strong>: {issue.messages.join("; ")}</li>)}</ul>
        </>}
      </section>}
      {status?.configured && status.leftovers && <Leftovers items={status.leftovers} unticked={status.untickedNames || []} admin={admin} busy={busy} onRemove={(chosen) => act("remove-leftovers", `${chosen.length} project${chosen.length === 1 ? " was" : "s were"} removed.`, { projects: chosen.map(({ id, version }) => ({ id, version })) })} />}
      <section className="portal-panel" aria-labelledby="sync-help-title">
        <h2 id="sync-help-title">How it works</h2>
        {status?.sheet && <>
          <details className="portal-sync-help">
            <summary>What never happens to your sheet</summary>
            <p>The portal never adds or deletes rows or columns, and never empties a cell. If you delete a row from the sheet, its project is hidden from the portal but not deleted.</p>
          </details>
          {status.report && <details className="portal-sync-help">
            <summary>Which details are kept up to date</summary>
            <p>{status.writesEnabled ? "Details marked “Both ways” can be edited in either place. The rest are changed in Smartsheet only." : "Details are changed in Smartsheet and copied to the portal. Edits made in the portal are not sent to the sheet."}</p>
            <div className="portal-tracker-scroll"><table><thead><tr><th scope="col">In the portal</th><th scope="col">Smartsheet column</th><th scope="col">Updates</th></tr></thead>
              <tbody>{status.report.fields.map((field) => <tr key={field.key}><td>{field.label}</td><td data-label="Smartsheet column">{field.column || "None"}</td><td data-label="Updates">{direction(field)}</td></tr>)}</tbody></table></div>
            {status.report.reference.length > 0 && <p className="portal-muted">Staff can also see these columns on each project, under All Smartsheet details: {status.report.reference.join(", ")}.</p>}
          </details>}
          {status.statusChoices && <details className="portal-sync-help">
            <summary>What each Smartsheet status means here</summary>
            <p>Clients see the status exactly as it is written in Smartsheet. The portal also uses it to move the progress bar.</p>
            <div className="portal-tracker-scroll"><table><thead><tr><th scope="col">Status in Smartsheet</th><th scope="col">Progress bar</th></tr></thead>
              <tbody>{status.statusChoices.map(choice => <tr key={choice.value}><td>{choice.value}</td><td data-label="Progress bar">{choice.stage ? `Moves to ${pipelineGroups[pipelineGroupIndex({ scopes: [], order: "Awaiting Confirmation", request: { stage: choice.stage } as ProjectRequest })].label}` : choice.known ? "Stays where it is" : <strong>New status. Ask your website administrator to add it</strong>}</td></tr>)}</tbody></table></div>
          </details>}
        </>}
        <details className="portal-sync-help">
          <summary>How SharePoint files get into a project</summary>
          <SharePointMapping />
        </details>
        <label className="portal-source-toggle"><input type="checkbox" role="switch" checked={sourceHints} onChange={event => setSourceHints(event.target.checked)} /> Show where each detail comes from when I point at it</label>
      </section>
    </div>
  );
}
