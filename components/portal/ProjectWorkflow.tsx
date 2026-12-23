"use client";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import Link from "next/link";
import { useState } from "react";
import type { DisplayProject } from "./PortalWorkspace";
import { invoiceLabel, money } from "./QuickBooksPanel";
import { displayDate, StatusBadge } from "./PortalWorkspace";
import { TellSBD } from "./NextStep";
import { QuickInstall, QuickOrder, QuickPayment } from "./ProjectWork";
import { projectInstall, paymentStatusText, orderStatusText } from "@/lib/portal/requests";

type Workflow = (action: string, data?: Record<string, unknown>) => Promise<unknown> | undefined;
/** Staff change a status by choosing it. Clients see it, and have a button for each thing they can tell SBD. */
export function ProjectOperations({ project, section, staff, canManage, busy, workflow, onChanged }: {
  project: DisplayProject; section: "payment" | "orders"; staff: boolean; canManage: boolean; busy: boolean; workflow: Workflow; onChanged?: () => Promise<void> | void;
}) {
  const payment = section === "payment";
  return <section className="portal-panel" id={section} data-source-project={project._id}>
    <h3>{payment ? "Payment" : "Order & installation"}</h3>
    <dl className="portal-request-summary">
      <div data-source={smartsheetHint(payment ? "payment" : "order")}><dt>{payment ? "Payment status" : "Order status"}</dt><dd>{staff ? payment ? <QuickPayment project={project} onChanged={onChanged} /> : <QuickOrder project={project} onChanged={onChanged} /> : <StatusBadge value={payment ? paymentStatusText(project) : orderStatusText(project)} />}</dd></div>
      {!payment && <div data-source={smartsheetHint("projectInstall")}><dt>Estimated installation</dt><dd>{staff ? <QuickInstall project={project} onChanged={onChanged} /> : displayDate(projectInstall(project))}</dd></div>}
    </dl>
    {staff && !payment && <p className="portal-muted">Changes save as you make them, and the client is emailed about them.</p>}
    {payment && staff && project.invoices && <div className="portal-invoice-list"><h4>QuickBooks invoices <small>Staff only</small></h4>
      <ul>{project.invoices.map(invoice => <li key={invoice.id}><strong>Invoice {invoice.number}</strong>: {invoiceLabel(invoice)}, {money(invoice.total)}{invoice.balance > 0 && invoice.balance < invoice.total ? ` (${money(invoice.balance)} owed)` : ""}</li>)}</ul>
      <p>These set the payment status. A status you confirm by hand stays until an invoice changes. <Link href="/portal/quickbooks">Manage invoices</Link></p>
    </div>}
    {!staff && canManage && <TellSBD project={project} kinds={payment ? ["report-payment"] : [...(project.order === "Awaiting Confirmation" ? [] : ["report-delivery", "delivery-issue"] as const), "request-install"]} busy={busy} act={(_, action, data) => workflow(action, data)} />}
  </section>;
}

/** Answers something a client reported, right under it in the history. */
export function ReportReply({ busy, send }: { busy: boolean; send: (resolution: "accepted" | "declined", note: string) => Promise<unknown> | undefined }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className="secondary" disabled={busy} onClick={() => setOpen(true)}>Reply</button>;
  return <form className="portal-report-reply" onSubmit={event => {
    event.preventDefault();
    const choice = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const note = String(new FormData(event.currentTarget).get("note") || "").trim();
    if (note) void send(choice?.value === "declined" ? "declined" : "accepted", note);
  }}>
    <label>Your reply<textarea name="note" rows={3} required maxLength={2000} autoFocus /></label>
    <small>This answers the report. If the official status should change too, update it under Order &amp; payment.</small>
    <div className="portal-actions">
      <button value="accepted" disabled={busy}>Accept</button>
      <button value="declined" className="secondary" disabled={busy}>Return for correction</button>
      <button type="button" className="portal-text-button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
    </div>
  </form>;
}
