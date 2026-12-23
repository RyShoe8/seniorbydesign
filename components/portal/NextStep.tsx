"use client";
import { useState } from "react";
import type { Actor } from "@/lib/portal/types";
import { decidingScopes, orderLabel, paymentReceived, projectAction, projectInstall, projectStage, quoteReady, quoteWord, reached } from "@/lib/portal/requests";
import { quoteFiles, quotesSkipped } from "@/lib/portal/quotes";
import { titleOf } from "@/lib/portal/names";
import { ask } from "./Ask";
import type { DisplayProject } from "./PortalWorkspace";
import { QuickField, QuickInstall, QuickOrder, QuickPayment } from "./ProjectWork";
import { ReleaseToOrder } from "./ProjectMilestones";
import { SendQuote } from "./QuoteFiles";

type Scope = DisplayProject["scopes"][number];
/** Sends one workflow action for a project. */
export type Act = (project: DisplayProject, action: string, data?: Record<string, unknown>) => Promise<unknown> | undefined;

/** What to say once something is done, and how to take it back when that is possible. */
export type Done = (message: string, undo?: { project: string; action: string; data: Record<string, unknown> }) => void;

const fileHref = (project: DisplayProject, id: string) =>
  `/api/portal/documents?project=${encodeURIComponent(project._id)}&document=${encodeURIComponent(id)}`;
const isAdminOf = (actor: Actor | null, ids: string[]) =>
  Boolean(actor?.memberships.some((m) => m.active && m.role === "admin" && ids.includes(m.organizationId)));
export const mayApprove = (project: DisplayProject, actor: Actor | null) =>
  isAdminOf(actor, [project.companyId, ...(project.operatorApproval ? [project.operatorId] : [])]);

export async function approveQuote(project: DisplayProject, scope: Scope, act: Act) {
  const document = project.documents.find((d) => d.id === scope.documentId)?.name, what = quoteWord(scope);
  const agreed = await ask({
    title: `Approve ${what} ${scope.quote}?`,
    detail: `${scope.label}, revision ${scope.revision}${document ? ` (${document})` : ""}. By approving, you confirm that you have reviewed this ${what} and its current document.${scope.kind === "budget" ? " SBD will prepare your presentation next, and you will be asked to approve a final quote after it." : scope.kind === "final" ? " SBD will send your contract and deposit invoice next." : ""} Your decision is recorded with your account.`,
    confirm: `Approve ${what}`,
  });
  if (agreed) void act(project, "approve", { quote: scope.quote, revision: scope.revision });
}

/** One quote waiting for the client: open it, then approve it or ask for changes, without going anywhere else. */
function QuoteDecision({ project, scope, actor, busy, act }: { project: DisplayProject; scope: Scope; actor: Actor | null; busy: boolean; act: Act }) {
  const [asking, setAsking] = useState(false);
  const canAsk = isAdminOf(actor, [project.companyId, project.operatorId]), what = quoteWord(scope);
  return <div className="portal-do">
    <p className="portal-do-what">{scope.kind === "budget" ? "First budget" : scope.kind === "final" ? "Final quote" : "Quote"} {scope.quote} · {scope.label}{scope.revision > 1 ? ` · Revision ${scope.revision}` : ""}</p>
    <div className="portal-do-actions">
      <a className="portal-link secondary" href={fileHref(project, scope.documentId!)} target="_blank" rel="noopener noreferrer">Open the {what}<span className="portal-sr-only"> {scope.quote} (opens in a new tab)</span></a>
      {mayApprove(project, actor) && <button type="button" disabled={busy} onClick={() => void approveQuote(project, scope, act)}>Approve {what}</button>}
      {canAsk && !asking && <button type="button" className="portal-text-button" disabled={busy} onClick={() => setAsking(true)}>Ask for changes</button>}
    </div>
    {!mayApprove(project, actor) && <p className="portal-muted">Your organization&apos;s administrator approves this {what}.</p>}
    {asking && <form className="portal-do-form" onSubmit={(event) => {
      event.preventDefault();
      const note = String(new FormData(event.currentTarget).get("note") || "").trim();
      if (note) void act(project, "request-changes", { note, quote: scope.quote });
    }}>
      <label>What would you like changed?<textarea name="note" rows={3} required maxLength={2000} autoFocus /></label>
      <div className="portal-do-actions"><button disabled={busy}>Send to SBD</button><button type="button" className="portal-text-button" onClick={() => setAsking(false)}>Cancel</button></div>
    </form>}
  </div>;
}

export const reports = {
  "report-payment": { button: "I sent a payment", label: "Anything SBD should know? (optional)", note: "Payment sent", done: "SBD has been told. They will confirm once the payment arrives." },
  "report-delivery": { button: "My delivery arrived", label: "Anything SBD should know? (optional)", note: "Delivery received", done: "SBD has been told your delivery arrived." },
  "delivery-issue": { button: "Something is wrong with a delivery", label: "What is wrong?", note: "", done: "SBD has your message and will reply here." },
  "request-install": { button: "Ask for an installation date", label: "Anything SBD should know? (optional)", note: "Installation date requested", done: "SBD has your request and will reply here." },
} as const;
export type Report = keyof typeof reports;

/** Buttons that say what they do. Each opens only the box it needs. */
export function TellSBD({ project, kinds, busy, act, primary = false }: { project: DisplayProject; kinds: Report[]; busy: boolean; act: Act; primary?: boolean }) {
  const [kind, setKind] = useState<Report | null>(null), [sent, setSent] = useState<Report | null>(null);
  if (sent) return <p className="portal-do-done" role="status">{reports[sent].done}</p>;
  const report = kind && reports[kind];
  if (!report) return <div className="portal-do-actions">{kinds.map((item) => <button type="button" key={item} className={primary ? undefined : "secondary"} disabled={busy} onClick={() => setKind(item)}>{reports[item].button}</button>)}</div>;
  return <form className="portal-do-form" onSubmit={async (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    if (await act(project, kind, { ...data, note: String(data.note || "").trim() || report.note }) !== false) { setSent(kind); setKind(null); }
  }}>
    {kind === "request-install" && <label>Which date would you like?<input name="value" type="date" required /></label>}
    <label>{report.label}<textarea name="note" rows={2} required={!report.note} maxLength={2000} autoFocus={kind !== "request-install"} /></label>
    <div className="portal-do-actions"><button disabled={busy}>Send to SBD</button><button type="button" className="portal-text-button" onClick={() => setKind(null)}>Cancel</button></div>
  </form>;
}

/** Whether the next step can be finished right where it is shown, rather than on the project's page. */
export function canDoHere(project: DisplayProject, staff: boolean) {
  const { owner, section } = projectAction(project, staff);
  if (owner !== (staff ? "sbd" : "client")) return false;
  if (staff) return section === "orders" || (["quotes", "approvals"].includes(section) && quoteFiles(project).ready.length > 0);
  return section === "orders" || section === "approvals" || (section === "presentation" && latestPresentations(project).length > 0);
}
/** Nothing for staff to do for now: the order is on track, or they skipped every quote file that was waiting. */
export const offToDo = (project: DisplayProject) => onTrack(project) || (projectAction(project, true).section === "quotes" && quotesSkipped(project));
/** Ordered, with an install date still ahead: nothing to do until something changes or the date arrives. */
function onTrack(project: DisplayProject) {
  const install = projectInstall(project);
  // While ordering, a final bill of lading means the truck is next, whatever the install date.
  if (projectStage(project) === "Awaiting Deposit" || (projectStage(project) !== "Installation Planning" && reached(project, "bolFinal"))) return false;
  return projectAction(project, true).section === "orders" && Boolean(install && install >= new Date().toLocaleDateString("en-CA"))
    && !["Awaiting Confirmation", "Not ordered", "Awaiting deposit"].includes(orderLabel(project));
}
const latestPresentations = (project: DisplayProject) => project.documents.filter((d) => d.category === "Presentations" && !d.historical && !d.removed).slice(0, 3);

/** The controls for a project's next step, so it can be done where it is read. Nothing is drawn when there is nothing to do here. */
export default function NextStep({ project, staff, actor, busy, act, onChanged, onDone }: {
  project: DisplayProject; staff: boolean; actor: Actor | null; busy: boolean; act: Act; onChanged: () => Promise<void> | void;
  /** Says what happened at the top of the page: once done, the project usually leaves the list it was on. */ onDone: Done;
}) {
  const [sending, setSending] = useState<DisplayProject["documents"][number] | null>(null);
  const { section } = projectAction(project, staff);
  const dialog = sending && <SendQuote key={sending.id} project={project} file={sending} onClose={() => setSending(null)} onSent={async (text) => { await onChanged(); onDone(text); }} />;
  if (!canDoHere(project, staff)) return dialog;
  const saved = async (ok = true) => { await onChanged(); if (ok) onDone(`${titleOf(project)} was updated.`); };
  if (!staff) {
    if (section === "approvals") return <>{decidingScopes(project).filter((scope) => scope.approval !== "Approved" && !scope.changesRequested && quoteReady(project, scope))
      .map((scope) => <QuoteDecision key={scope.quote} project={project} scope={scope} actor={actor} busy={busy} act={act} />)}</>;
    if (section === "presentation") return <div className="portal-do-actions">{latestPresentations(project).map((file, index) => <a key={file.id} className={`portal-link ${index ? "secondary" : ""}`} href={fileHref(project, file.id)} target="_blank" rel="noopener noreferrer">{index ? `Open ${file.name}` : "Open the presentation"}<span className="portal-sr-only"> (opens in a new tab)</span></a>)}</div>;
    return <TellSBD project={project} kinds={["report-payment"]} busy={busy} act={act} primary />;
  }
  const dated = (field: "contractSigned" | "truckLoaded", label: string) => !reached(project, field) && <div><span>{label}</span><QuickField project={project} field={field} label={label} type="date" value="" onChanged={saved} /></div>;
  if (section === "orders" && projectStage(project) === "Awaiting Deposit") return <div className="portal-do-stack">
    {(!reached(project, "contractSigned") || !paymentReceived(project)) && <div className="portal-do-fields">
      {dated("contractSigned", "Contract signed on")}
      {!paymentReceived(project) && <div><span>Payment</span><QuickPayment project={project} onChanged={saved} /></div>}
    </div>}
    {paymentReceived(project) && <div className="portal-do-actions"><ReleaseToOrder project={project} onChanged={saved} /></div>}
  </div>;
  if (section === "orders") return <div className="portal-do-fields">
    {reached(project, "bolFinal") ? dated("truckLoaded", "Truck loaded on") : <div><span>Order</span><QuickOrder project={project} onChanged={saved} /></div>}
    <div><span>Install date</span><QuickInstall project={project} onChanged={saved} /></div>
  </div>;
  const { ready } = quoteFiles(project);
  const skip = async (file: DisplayProject["documents"][number]) => {
    if (await act(project, "remove-quote-file", { documentId: file.id }) === false) return;
    const last = ready.length === 1 && section === "quotes";
    onDone(`${file.name} was skipped. Nothing was sent to the client.${last ? ` ${titleOf(project)} is off the to-do list until another quote file arrives.` : ""}`,
      { project: project._id, action: "restore-quote-file", data: { documentId: file.id } });
  };
  return <>
    <ul className="portal-do-files">{ready.slice(0, 2).map((file) => <li key={file.id}>
      <a href={fileHref(project, file.id)} target="_blank" rel="noopener noreferrer">{file.name}<span className="portal-sr-only"> (opens in a new tab)</span></a>
      <span className="portal-do-file-actions">
        <button type="button" className="secondary" disabled={busy} onClick={() => void skip(file)}>Skip<span className="portal-sr-only">: {file.name}</span></button>
        <button type="button" disabled={busy} onClick={() => setSending(file)}>Send to client<span className="portal-sr-only">: {file.name}</span></button>
      </span>
    </li>)}</ul>
    {dialog}
  </>;
}
