"use client";
import { useCallback, useEffect, useState } from "react";
import type { QuickBooksStatus, ShownInvoice } from "@/lib/quickbooks/sync";
import { holdsDeposit } from "@/lib/quickbooks/match";
import { ask } from "./Ask";

type Status = Omit<QuickBooksStatus, "connectedAt" | "lastSyncAt"> & { connectedAt: string | null; lastSyncAt: string | null };
const stateLabel: Record<ShownInvoice["state"], string> = { void: "Voided", draft: "Not sent", sent: "Sent", partial: "Partially paid", overdue: "Overdue", paid: "Paid" };
/** An invoice's status in words, telling a deposit from the full amount. */
export const invoiceLabel = (invoice: Pick<ShownInvoice, "state" | "deposit" | "payments">) => holdsDeposit(invoice) ? "Deposit received" : invoice.state === "paid" ? "Paid in full" : stateLabel[invoice.state];
export const money = (amount: number) => amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
const day = (value: string) => value ? new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }) : "None";
const how: Record<string, string> = { names: "Matched by name", customer: "Matched by customer", staff: "Matched by SBD staff" };

/** Why Intuit's page came back without a connection. */
const problems: Record<string, string> = {
  expired: "QuickBooks was not connected. The request was declined or took too long. Please start again.",
  admin: "Only an SBD administrator can connect QuickBooks.",
  failed: "QuickBooks could not be connected. Please try again.",
};

/** Shown in place of the name of a project that is not ticked on the sheet. */
const UNTICKED = "Not shown in the portal";
type Act = (data: Record<string, unknown>, done: string) => void;
function Matcher({ invoice, projects, busy, act }: { invoice: ShownInvoice; projects: Status["projects"]; busy: boolean; act: Act }) {
  const [projectId, setProjectId] = useState(invoice.projectId || (invoice.candidates.length === 1 ? invoice.candidates[0] : ""));
  const [always, setAlways] = useState(false);
  const likely = projects.filter(project => invoice.candidates.includes(project._id)), rest = projects.filter(project => !likely.includes(project));
  const option = (project: Status["projects"][number]) => <option key={project._id} value={project._id}>{project.title}{project.archived ? " (hidden from clients)" : ""}</option>;
  return <div className="portal-invoice-match">
    <select aria-label={`Project for invoice ${invoice.number}`} value={projectId} onChange={event => setProjectId(event.target.value)}>
      <option value="">Choose a project</option>
      {likely.length > 0 && <optgroup label="Likely">{likely.map(option)}</optgroup>}
      <optgroup label={likely.length ? "All other projects" : "All projects"}>{rest.map(option)}</optgroup>
    </select>
    <label><input type="checkbox" checked={always} onChange={event => setAlways(event.target.checked)} /> Use for every invoice to this customer</label>
    <div className="portal-actions">
      <button disabled={busy || !projectId || (projectId === invoice.projectId && !always)} onClick={() => act({ action: "match", invoiceId: invoice.id, projectId, always }, `Invoice ${invoice.number} is matched.`)}>Match</button>
      {invoice.projectId
        ? <button className="secondary" disabled={busy} onClick={() => act({ action: "unmatch", invoiceId: invoice.id }, `Invoice ${invoice.number} was taken off its project.`)}>Remove</button>
        : <button className="secondary" disabled={busy} onClick={() => act({ action: "ignore", invoiceId: invoice.id }, `Invoice ${invoice.number} was set aside.`)}>Not for the portal</button>}
    </div>
  </div>;
}
function InvoiceTable({ invoices, projects, busy, act, showMatch = false }: { invoices: ShownInvoice[]; projects: Status["projects"]; busy: boolean; act: Act; showMatch?: boolean }) {
  return <div className="portal-tracker-scroll"><table>
    <thead><tr><th scope="col">Invoice</th><th scope="col">QuickBooks customer</th><th scope="col">Status</th><th scope="col">Amount</th>{showMatch && <th scope="col">This invoice is for</th>}<th scope="col">Project</th></tr></thead>
    <tbody>{invoices.map(invoice => <tr key={invoice.id}>
      <td><strong>{invoice.number}</strong><small>{day(invoice.date)}</small></td>
      <td>{invoice.customer || "None"}</td>
      <td>{invoiceLabel(invoice)}{invoice.due && invoice.balance > 0 && <small>Due {day(invoice.due)}</small>}</td>
      <td>{money(invoice.total)}{invoice.balance > 0 && invoice.balance < invoice.total && <small>{money(invoice.balance)} owed</small>}</td>
      {showMatch && <td><select aria-label={`What invoice ${invoice.number} is for`} disabled={busy} value={invoice.deposit ? "deposit" : "full"} onChange={event => act({ action: "asks-for", invoiceId: invoice.id, deposit: event.target.value === "deposit" }, `Invoice ${invoice.number} now counts as ${event.target.value === "deposit" ? "a deposit" : "the full amount"}.`)}>
        <option value="deposit">A deposit</option><option value="full">The full amount</option>
      </select></td>}
      <td>{showMatch
        ? <>{projects.find(project => project._id === invoice.projectId)?.title || UNTICKED}{invoice.matchedBy && <small>{how[invoice.matchedBy]}</small>}<details><summary>Change</summary><Matcher key={invoice.projectId} invoice={invoice} projects={projects} busy={busy} act={act} /></details></>
        : <Matcher invoice={invoice} projects={projects} busy={busy} act={act} />}</td>
    </tr>)}</tbody>
  </table></div>;
}

export function QuickBooksView({ status, admin, busy, act, connect }: { status: Status; admin: boolean; busy: boolean; act: Act; connect: () => void }) {
  const names = new Map(status.projects.map(project => [project._id, project.title]));
  const table = { projects: status.projects, busy, act };
  if (!status.connected) return <>
    <p>{status.configured ? "QuickBooks is ready to connect. A QuickBooks administrator signs in on Intuit's page and approves it. The portal only reads invoices and customers." : "QuickBooks is not set up yet. The keys from the Intuit app need to be added to the website's settings first."}</p>
    {admin && status.redirectUri && <p className="portal-muted">Redirect address for the Intuit app: <code>{status.redirectUri}</code></p>}
    {status.configured && (admin ? <div className="portal-actions"><button disabled={busy} onClick={connect}>Connect QuickBooks</button></div> : <p>Ask an SBD administrator to connect it.</p>)}
  </>;
  return <>
    {status.expired && <p className="portal-alert">QuickBooks needs to be connected again. Payment statuses stay as they are until then.</p>}
    {!status.expired && status.lastError && <p className="portal-alert">{status.lastError}</p>}
    <dl className="portal-project-stats">
      <div><dt>Matched</dt><dd>{status.counts.matched}</dd></div>
      <div><dt>Need a project</dt><dd>{status.counts.review}</dd></div>
      <div><dt>Not marked as sent</dt><dd>{status.unsent.length}</dd></div>
      <div><dt>Last check</dt><dd>{status.lastSyncAt ? new Date(status.lastSyncAt).toLocaleString() : "Not yet"}</dd></div>
    </dl>
    <div className="portal-actions">
      {!status.expired && <button disabled={busy} onClick={() => act({ action: "sync" }, "QuickBooks is up to date.")}>Check now</button>}
      {admin && status.expired && <button disabled={busy} onClick={connect}>Connect again</button>}
      {admin && <button className="secondary" disabled={busy} onClick={async () => { if (await ask({ title: "Disconnect QuickBooks?", detail: "Payment statuses stay as they are and stop updating. Your matches are kept in case you connect again.", confirm: "Disconnect" })) act({ action: "disconnect" }, "QuickBooks is disconnected."); }}>Disconnect</button>}
    </div>
    <p className="portal-muted">QuickBooks is checked every 15 minutes. Clients see the payment status, not the invoices.</p>
    {status.unsent.length > 0 && <>
      <h2>Not marked as sent</h2>
      <p>QuickBooks only knows an invoice went out when it was emailed from QuickBooks. If you sent one another way, mark it here.</p>
      <div className="portal-tracker-scroll"><table>
        <thead><tr><th scope="col">Invoice</th><th scope="col">Project</th><th scope="col">Amount</th><th scope="col">Sent another way?</th></tr></thead>
        <tbody>{status.unsent.map(invoice => <tr key={invoice.id}><td><strong>{invoice.number}</strong><small>{day(invoice.date)}</small></td><td>{names.get(invoice.projectId || "") || UNTICKED}</td><td>{money(invoice.total)}</td>
          <td><button disabled={busy} onClick={() => act({ action: "mark-sent", invoiceId: invoice.id }, `Invoice ${invoice.number} is marked as sent.`)}>Mark as sent</button></td></tr>)}</tbody>
      </table></div>
    </>}
    {status.review.length > 0 && <>
      <h2>Need a project</h2>
      <p>These name an organization in the portal, but not one clear project. Clients see nothing from them until you match them.</p>
      <InvoiceTable invoices={status.review} {...table} />
    </>}
    {status.matched.length > 0 && <details><summary>Matched invoices ({status.counts.matched})</summary>
      <p>The portal works out whether each invoice is for a deposit or the full amount. If one is wrong, change it here and the project&apos;s payment status follows.</p>
      <InvoiceTable invoices={status.matched} {...table} showMatch />
      {status.matched.some(invoice => invoice.marked && !invoice.emailed) && <><h3>Marked as sent by SBD</h3><ul>{status.matched.filter(invoice => invoice.marked && !invoice.emailed).map(invoice => <li key={invoice.id}>Invoice {invoice.number} <button className="secondary" disabled={busy} onClick={() => act({ action: "unmark-sent", invoiceId: invoice.id }, `Invoice ${invoice.number} is no longer marked as sent.`)}>Undo</button></li>)}</ul></>}
    </details>}
    {status.other.length > 0 && <details><summary>Other QuickBooks invoices ({status.counts.other})</summary><p>These don&apos;t name an organization in the portal.</p><InvoiceTable invoices={status.other} {...table} /></details>}
    {status.ignored.length > 0 && <details><summary>Set aside ({status.counts.ignored})</summary><InvoiceTable invoices={status.ignored} {...table} /></details>}
    {[["matched", status.matched], ["review", status.review], ["other", status.other], ["ignored", status.ignored]].some(([key, list]) => status.counts[key as keyof Status["counts"]] > list.length) && <p className="portal-muted">Long lists show the newest 300 invoices.</p>}
  </>;
}

export default function QuickBooksPanel({ admin, onChanged }: { admin: boolean; onChanged?: () => Promise<void> }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const call = useCallback(async (path: string, data?: Record<string, unknown>) => {
    const response = await fetch(`/api/portal/quickbooks${path}`, data ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) } : undefined);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }, []);
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true); setMessage("");
    try { await work(); } catch (error) { setMessage(error instanceof Error ? error.message : "Please try again."); } finally { setBusy(false); }
  }, []);
  const act: Act = (data, done) => void run(async () => { setStatus(await call("", data)); setMessage(done); await onChanged?.(); });
  const connect = () => void run(async () => { window.location.assign((await call("/connect", {})).url); });
  useEffect(() => {
    // Back from Intuit: say how it went, then load the first invoices.
    const query = new URLSearchParams(window.location.search), problem = query.get("problem"), connected = query.has("connected");
    if (problem || connected) window.history.replaceState(null, "", window.location.pathname);
    void run(async () => {
      setStatus(await call(""));
      if (connected) { setMessage("QuickBooks is connected. Reading your invoices…"); setStatus(await call("", { action: "sync" })); setMessage("QuickBooks is connected."); }
      else if (problem) setMessage(problems[problem] || problems.failed);
    });
  }, [call, run]);
  return <section className="portal-panel portal-smartsheet portal-quickbooks">
    {message && <p className="portal-alert" role="status">{message}</p>}
    {!status && !message && <p>Checking the connection…</p>}
    {status && <QuickBooksView status={status} admin={admin} busy={busy} act={act} connect={connect} />}
  </section>;
}
