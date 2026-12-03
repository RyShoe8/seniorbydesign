"use client";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import { useState } from "react";
import type { DisplayProject } from "./PortalWorkspace";
import { displayDate, StatusBadge } from "./PortalWorkspace";
import { WaitingBadge } from "./ProjectWork";
import { projectAction, projectInstall, paymentStatusText, orderStatusText, approvalState, projectPhase, projectWorkflow, paymentLabel, orderLabel, paymentStages, orderStages } from "@/lib/portal/requests";

type Workflow = (action: string, data?: Record<string, unknown>) => Promise<unknown> | undefined;
export function ProjectProgress({ project, staff = false, showStats = true, showTimeline = true }: { project: DisplayProject; staff?: boolean; showStats?: boolean; showTimeline?: boolean }) {
  const next = projectAction(project, staff);
  return <>
    {showStats && <div className={`portal-next-action owner-${next.owner}`}><div><WaitingBadge project={project} staff={staff} /><p>{next.label}</p></div>{next.owner !== "none" && <a className="portal-link" href={`#${next.section}`}>{next.cta} →</a>}</div>}
    {showStats && <dl className="portal-project-stats">
      <div tabIndex={0} data-source={smartsheetHint("request.stage")}><dt>Stage</dt><dd>{projectPhase(project)}</dd></div>
      {project.request?.projectPhase && <div tabIndex={0} data-source={smartsheetHint("request.projectPhase")}><dt>Project phase</dt><dd>{project.request.projectPhase}</dd></div>}
      <div tabIndex={0} data-source={smartsheetHint("approval")}><dt>Approval</dt><dd>{approvalState(project)}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("payment")}><dt>Payment</dt><dd>{paymentStatusText(project)}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("order")}><dt>Order</dt><dd>{orderStatusText(project)}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("install")}><dt>Estimated installation</dt><dd>{displayDate(projectInstall(project))}</dd></div>
    </dl>}
    {showTimeline && <section className="portal-workflow-panel" aria-labelledby="project-workflow-title">
      <h2 id="project-workflow-title">Workflow</h2>
      <ol className="portal-workflow-timeline">{projectWorkflow(project).map((step, index) => <li key={`${index}-${step.id}`} className={`is-${step.state}`} aria-current={step.state === "current" ? "step" : undefined}><span>{index + 1}. {step.label}</span></li>)}</ol>
      <p className="portal-muted">{project.request ? "SBD manages the current phase. Approval, payment, and order statuses are tracked separately." : "The current phase has not been recorded for this project. SBD can set it under Request & Quote."}</p>
    </section>}
  </>;
}

export function ProjectOperations({ project, section, staff, canManage, busy, workflow }: {
  project: DisplayProject; section: "payment" | "orders"; staff: boolean; canManage: boolean; busy: boolean; workflow: Workflow;
}) {
  const payment = section === "payment";
  const [field, setField] = useState(payment ? "payment" : "order");
  const [action, setAction] = useState(payment ? "report-payment" : "report-delivery");
  return <section className="portal-panel" id={section}>
    <h2>{payment ? "Payment" : "Order & Install"}</h2>
    <dl className="portal-request-summary">
      <div tabIndex={0} data-source={smartsheetHint(payment ? "payment" : "order")}><dt>{payment ? "Payment status" : "Order status"}</dt><dd><StatusBadge value={payment ? paymentStatusText(project) : orderStatusText(project)} /></dd></div>
      <div tabIndex={0} data-source={smartsheetHint("request.stage")}><dt>Stage</dt><dd>{projectPhase(project)}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint(payment ? "approval" : "install")}><dt>{payment ? "Approval status" : "Estimated installation"}</dt><dd>{payment ? approvalState(project) : displayDate(projectInstall(project))}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("request.assignedTo")}><dt>SBD owner</dt><dd>{project.request?.assignedTo || "Unassigned"}</dd></div>
    </dl>
    <p>{staff ? "Confirm official project statuses below. Each change is recorded in the project activity." : "Send an update for SBD to review. SBD confirms the official payment, delivery, and installation status."}</p>
    {canManage && <details><summary>{staff ? "Confirm a status update" : "Send an update to SBD"}</summary><form key={`${section}-${project.version}`} className="portal-request-form" onSubmit={e => {
      e.preventDefault(); const data = Object.fromEntries(new FormData(e.currentTarget));
      void workflow(staff ? "status" : action, { ...data, field: staff ? field : undefined });
    }}>
      {staff ? <>
        {!payment && <label title={smartsheetHint(field)}>Status field<select title={smartsheetHint(field)} value={field} onChange={e => setField(e.target.value)}><option title={smartsheetHint()} value="order">Order status</option><option title={smartsheetHint("install")} value="install">Anticipated installation</option></select></label>}
        <label title={smartsheetHint(field)}>{field === "install" ? "Estimated installation date" : "Official status"}
          {field === "install" ? <input title={smartsheetHint("install")} key="install" name="value" type="date" defaultValue={project.install || ""} /> : <select title={smartsheetHint(field)} key={field} name="value" defaultValue={payment ? paymentLabel(project) : orderLabel(project)}>{(payment ? Array.from(new Set([paymentLabel(project), ...paymentStages])) : Array.from(new Set([orderLabel(project), ...orderStages]))).map(value => <option title={smartsheetHint(field)} key={value}>{value}</option>)}</select>}
        </label>
      </> : <>
        <label title={smartsheetHint()}>Update type<select title={smartsheetHint()} value={action} onChange={e => setAction(e.target.value)}>{payment ? <option title={smartsheetHint()} value="report-payment">Report payment sent</option> : <><option title={smartsheetHint()} value="report-delivery">Report delivery received</option><option title={smartsheetHint()} value="delivery-issue">Report delivery issue</option><option title={smartsheetHint()} value="request-install">Request installation date</option></>}</select></label>
        {action === "request-install" && <label title={smartsheetHint()}>Requested installation date<input title={smartsheetHint()} name="value" type="date" required /></label>}
      </>}
      <label title={smartsheetHint()}>Details / reason<textarea title={smartsheetHint()} name="note" rows={3} required maxLength={2000} placeholder="Include dates, references, and relevant details." /></label>
      <button disabled={busy}>{staff ? "Confirm status update" : "Send update to SBD"}</button>
    </form></details>}
  </section>;
}
