"use client";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import Link from "next/link";
import { useState } from "react";
import type { DisplayProject } from "./PortalWorkspace";
import { invoiceStateLabel, money } from "./QuickBooksPanel";
import { displayDate, StatusBadge } from "./PortalWorkspace";
import { WaitingBadge } from "./ProjectWork";
import { projectAction, projectInstall, paymentStatusText, orderStatusText, projectPhase, sheetText, projectWorkflow, paymentLabel, orderLabel, paymentStages, orderStages } from "@/lib/portal/requests";
import { quotesStatus } from "@/lib/portal/quotes";

type Workflow = (action: string, data?: Record<string, unknown>) => Promise<unknown> | undefined;
export function ProjectProgress({ project, staff = false, showStats = true, showTimeline = true }: { project: DisplayProject; staff?: boolean; showStats?: boolean; showTimeline?: boolean }) {
  const next = projectAction(project, staff);
  return <>
    {showStats && <div className={`portal-next-action owner-${next.owner}`}><div><WaitingBadge project={project} staff={staff} /><p>{next.label}</p></div>{next.owner !== "none" && <a className="portal-link" href={`#${next.section}`}>{next.cta} →</a>}</div>}
    {showStats && <dl className="portal-project-stats" data-source-project={project._id}>
      <div tabIndex={0} data-source={smartsheetHint("request.stage")}><dt>Stage</dt><dd>{projectPhase(project)}</dd></div>
      {project.request?.projectPhase && <div tabIndex={0} data-source={smartsheetHint("request.projectPhase")}><dt>Project phase</dt><dd>{sheetText(project.request.projectPhase)}</dd></div>}
      {quotesStatus(project, staff) && <div tabIndex={0} data-source={smartsheetHint("approval")}><dt>Quote</dt><dd>{quotesStatus(project, staff)}</dd></div>}
      <div tabIndex={0} data-source={smartsheetHint("payment")}><dt>Payment</dt><dd>{paymentStatusText(project)}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("order")}><dt>Order</dt><dd>{orderStatusText(project)}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("projectInstall")}><dt>Estimated installation</dt><dd>{displayDate(projectInstall(project))}</dd></div>
    </dl>}
    {showTimeline && <section className="portal-workflow-panel" aria-labelledby="project-workflow-title">
      <h2 id="project-workflow-title">Workflow</h2>
      <ol className="portal-workflow-timeline">{projectWorkflow(project).map((step, index) => <li key={`${index}-${step.id}`} className={`is-${step.state}`} aria-current={step.state === "current" ? "step" : undefined}><span>{index + 1}. {step.label}</span></li>)}</ol>
    </section>}
  </>;
}

export function ProjectOperations({ project, section, staff, canManage, busy, workflow }: {
  project: DisplayProject; section: "payment" | "orders"; staff: boolean; canManage: boolean; busy: boolean; workflow: Workflow;
}) {
  const payment = section === "payment";
  const [field, setField] = useState(payment ? "payment" : "order");
  const [action, setAction] = useState(payment ? "report-payment" : "report-delivery");
  return <section className="portal-panel" id={section} data-source-project={project._id}>
    <h2>{payment ? "Payment" : "Order & installation"}</h2>
    <dl className="portal-request-summary">
      <div tabIndex={0} data-source={smartsheetHint(payment ? "payment" : "order")}><dt>{payment ? "Payment status" : "Order status"}</dt><dd><StatusBadge value={payment ? paymentStatusText(project) : orderStatusText(project)} /></dd></div>
      {!payment && <div tabIndex={0} data-source={smartsheetHint("projectInstall")}><dt>Estimated installation</dt><dd>{displayDate(projectInstall(project))}</dd></div>}
    </dl>
    {payment && staff && project.invoices && <div className="portal-invoice-list"><h3>QuickBooks invoices <small>Staff only</small></h3>
      <ul>{project.invoices.map(invoice => <li key={invoice.id}><strong>Invoice {invoice.number}</strong>: {invoiceStateLabel[invoice.state]}, {money(invoice.total)}{invoice.balance > 0 && invoice.balance < invoice.total ? ` (${money(invoice.balance)} owed)` : ""}</li>)}</ul>
      <p>These set the payment status. A status you confirm by hand stays until an invoice changes. <Link href="/portal/quickbooks">Manage invoices</Link></p>
    </div>}
    <p>{staff ? "Each change you confirm is recorded in the project history." : "Send an update for SBD to review. SBD confirms the official payment, delivery, and installation status."}</p>
    {canManage && <details><summary>{staff ? "Confirm a status update" : "Send an update to SBD"}</summary><form key={`${section}-${project.version}`} className="portal-request-form" onSubmit={e => {
      e.preventDefault(); const data = Object.fromEntries(new FormData(e.currentTarget));
      void workflow(staff ? "status" : action, { ...data, field: staff ? field : undefined });
    }}>
      {staff ? <>
        {!payment && <label data-source={smartsheetHint(field)}>Status field<select data-source={smartsheetHint(field)} value={field} onChange={e => setField(e.target.value)}><option value="order">Order status</option><option value="install">Anticipated installation</option></select></label>}
        <label data-source={smartsheetHint(field)}>{field === "install" ? "Estimated installation date" : "Official status"}
          {field === "install" ? <input data-source={smartsheetHint("install")} key="install" name="value" type="date" defaultValue={project.install || ""} /> : <select data-source={smartsheetHint(field)} key={field} name="value" defaultValue={payment ? paymentLabel(project) : orderLabel(project)}>{(payment ? Array.from(new Set([paymentLabel(project), ...paymentStages])) : Array.from(new Set([orderLabel(project), ...orderStages]))).map(value => <option key={value}>{value}</option>)}</select>}
        </label>
      </> : <>
        <label>Update type<select value={action} onChange={e => setAction(e.target.value)}>{payment ? <option value="report-payment">Report payment sent</option> : <><option value="report-delivery">Report delivery received</option><option value="delivery-issue">Report delivery issue</option><option value="request-install">Request installation date</option></>}</select></label>
        {action === "request-install" && <label>Requested installation date<input name="value" type="date" required /></label>}
      </>}
      <label>Details / reason<textarea name="note" rows={3} required maxLength={2000} placeholder="Include dates, references, and relevant details." /></label>
      <button disabled={busy}>{staff ? "Confirm status update" : "Send update to SBD"}</button>
    </form></details>}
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
