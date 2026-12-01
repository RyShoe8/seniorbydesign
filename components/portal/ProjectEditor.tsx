"use client";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import { useEffect, useRef, useState } from "react";
import type { Organization } from "@/lib/portal/types";
import type { DisplayProject } from "./PortalWorkspace";
import { approvalState, orderLabel, orderStages, paymentLabel, paymentStages, presentationStages, requestStages, requestTypes } from "@/lib/portal/requests";

export function ProjectEditor({ project, organizations, onSaved, buttonLabel }: {
  project?: DisplayProject; organizations: Organization[]; onSaved: (id: string) => Promise<void> | void; buttonLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = project?.request;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  useEffect(() => { dialog.current?.close(); setError(""); }, [project?._id]);
  const select = (name: string, label: string, options: readonly string[], value?: string) => <label title={smartsheetHint(name)}>{label}<select title={smartsheetHint(name)} name={name} defaultValue={value || options[0]}>{Array.from(new Set(value ? [value, ...options] : options)).map(option => <option title={smartsheetHint(name)} key={option}>{option}</option>)}</select></label>;
  return <>
    <button type="button" onClick={() => { setError(""); dialog.current?.showModal(); }}>{buttonLabel || (project ? "Edit project details" : "+ New request")}</button>
    <dialog className="portal-project-dialog" ref={dialog} aria-labelledby={`editor-title-${project?._id || "new"}`} onCancel={event => { if (busy) event.preventDefault(); }} onClick={event => { if (event.target === event.currentTarget && !busy) dialog.current?.close(); }}>
      <div className="portal-project-dialog-body">
        <h2 id={`editor-title-${project?._id || "new"}`}>{project ? "Update Project" : "New Remodel / Project Request"}</h2>
        <p>Project details, scope, and workflow are managed by SBD. Approval decisions are recorded against the published quote revision.</p>
        {error && <p className="portal-alert" role="alert">{error}</p>}
        <form key={`${project?._id || "new"}-${project?.version || 0}`} onSubmit={async event => {
          event.preventDefault(); setError(""); setBusy(true);
          const fields = Object.fromEntries(new FormData(event.currentTarget));
          try {
            const response = await fetch("/api/portal/manage-project", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...fields, action: project ? "update" : "create", id: project?._id, version: project?.version, archived: fields.archived === "on" }) });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "Could not save project");
            await onSaved(result.id || project?._id);
            dialog.current?.close();
          } catch (error) { setError(error instanceof Error ? error.message : "Please try again"); }
          finally { setBusy(false); }
        }}>
          <fieldset disabled={busy}>
            <div className="portal-request-form-grid">
              <label title={smartsheetHint("companyId")}>Client<select title={smartsheetHint("companyId")} name="companyId" required defaultValue={project?.companyId || ""} disabled={!!project}><option title={smartsheetHint("companyId")} value="" disabled>Choose a client</option>{organizations.filter(o => o.type === "company" && o.active).map(o => <option title={smartsheetHint("companyId")} key={o._id} value={o._id}>{o.name}</option>)}</select></label>
              <label title={smartsheetHint("name")}>Community / project<input title={smartsheetHint("name")} name="name" required maxLength={200} defaultValue={project?.name} /></label>
              {select("type", "Project type", requestTypes, request?.type)}
              <label title={smartsheetHint("location")}>Location<input title={smartsheetHint("location")} name="location" required defaultValue={project?.location} /></label>
              <label title={smartsheetHint("operatorId")}>Operator<select title={smartsheetHint("operatorId")} name="operatorId" required defaultValue={project?.operatorId || ""}><option title={smartsheetHint("operatorId")} value="" disabled>Choose an operator</option>{organizations.filter(o => o.type === "operator" && o.active).map(o => <option title={smartsheetHint("operatorId")} key={o._id} value={o._id}>{o.name}</option>)}</select></label>
              <label title={smartsheetHint("address")}>Address<input title={smartsheetHint("address")} name="address" required maxLength={500} defaultValue={project?.address} /></label>
              <label title={smartsheetHint("requestSummary")}>Request / scope<textarea title={smartsheetHint("requestSummary")} name="requestSummary" required rows={2} maxLength={2000} defaultValue={request?.summary || project?.summary} /></label>
              <label title={smartsheetHint("receivedAt")}>Request date<input title={smartsheetHint("receivedAt")} name="receivedAt" type="date" required defaultValue={request?.receivedAt || today} /></label>
              <label title={smartsheetHint("quoteReference")}>Quote reference<input title={smartsheetHint("quoteReference")} name="quoteReference" maxLength={100} defaultValue={request?.quoteReference || project?.scopes.map(scope => scope.quote).join(", ")} /></label>
              <label title={smartsheetHint("quotedAmount")}>Quoted amount · internal (USD)<input title={smartsheetHint("quotedAmount")} name="quotedAmount" type="number" min="0" max="10000000000" step="0.01" defaultValue={request?.quotedAmount} /></label>
              {request?.sheetStatus
                ? <label title={smartsheetHint("request.sheetStatus")}>Current stage<input title={smartsheetHint("request.sheetStatus")} readOnly value={request.sheetStatus} /><input type="hidden" name="stage" value={request.stage} /><small>From the Status column in Smartsheet. Change it there.</small></label>
                : select("stage", "Current stage", requestStages, request?.stage)}
              {select("presentation", "Presentation", presentationStages, request?.presentation)}
              <label title={smartsheetHint("")}>Approval<input title={smartsheetHint("")} readOnly value={project ? approvalState(project) : "Not requested"} /><small>Managed in the Approvals tab.</small></label>
              {select("paymentDetail", "Payment", paymentStages, project ? paymentLabel(project) : "Not invoiced")}
              {select("orderDetail", "Order", orderStages, project ? orderLabel(project) : "Not ordered")}
              <label title={smartsheetHint("install")}>Anticipated installation<input title={smartsheetHint("install")} name="install" type="date" defaultValue={project?.install || ""} /></label>
              <label title={smartsheetHint("contactName")}>Client contact<input title={smartsheetHint("contactName")} name="contactName" maxLength={200} defaultValue={request?.contactName} /></label>
              <label title={smartsheetHint("contactEmail")}>Contact email<input title={smartsheetHint("contactEmail")} name="contactEmail" type="email" maxLength={320} defaultValue={request?.contactEmail} /></label>
              <label title={smartsheetHint("assignedTo")}>SBD owner<input title={smartsheetHint("assignedTo")} name="assignedTo" maxLength={200} defaultValue={request?.assignedTo} /></label>
              <label title={smartsheetHint("progressEstimate")}>Progress estimate %<input title={smartsheetHint("progressEstimate")} name="progressEstimate" type="number" min="0" max="100" defaultValue={request?.progressEstimate ?? 0} /></label>
            </div>
            {project && <label title={smartsheetHint("filesFolder")}>SharePoint folder<input title={smartsheetHint("filesFolder")} name="filesFolder" type="url" defaultValue={project.filesFolder || ""} placeholder="Link to this project's folder in Comm - Remodels" /><small>{project.filesFolderAuto ? "Found automatically from the project's name. " : ""}Presentations and project documents in this folder are brought into the portal automatically. Leave empty to let the portal find the folder by itself.</small></label>}
            <label title={smartsheetHint("summary")}>Project summary<textarea title={smartsheetHint("summary")} name="summary" rows={2} maxLength={4000} defaultValue={project?.summary} /></label>
            <label title={smartsheetHint("clientNotes")}>Client notes<textarea title={smartsheetHint("clientNotes")} name="clientNotes" rows={2} maxLength={4000} defaultValue={request?.clientNotes} /><small>Shown to the client and emailed to them when it changes. On projects linked to Smartsheet, the sheet&apos;s Client Notes column replaces this.</small></label>
            <label title={smartsheetHint("notes")}>SBD notes (staff only)<textarea title={smartsheetHint("notes")} name="notes" rows={2} maxLength={2000} defaultValue={request?.notes} /><small>Never shown to clients.</small></label>
            {project && <label title={smartsheetHint("archived")} className="portal-review-confirm"><input title={smartsheetHint("archived")} name="archived" type="checkbox" defaultChecked={project.archived} />Archive project (removes external access)</label>}
          </fieldset>
          <div className="portal-dialog-footer"><button type="button" className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button><button disabled={busy}>{busy ? "Saving…" : project ? "Save changes" : "Add request"}</button></div>
        </form>
      </div>
    </dialog>
  </>;
}
