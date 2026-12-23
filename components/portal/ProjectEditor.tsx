"use client";
import { titleOf } from "@/lib/portal/names";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import { useEffect, useRef, useState } from "react";
import type { Organization } from "@/lib/portal/types";
import type { DisplayProject } from "./PortalWorkspace";
import { orderLabel, orderStages, paymentLabel, paymentStages, presentationStages, requestStages, requestTypes, sheetText } from "@/lib/portal/requests";
import { quotesStatus } from "@/lib/portal/quotes";

export function ProjectEditor({ project, organizations, onSaved, buttonLabel }: {
  project?: DisplayProject; organizations: Organization[]; onSaved: (id: string) => Promise<void> | void; buttonLabel?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = project?.request;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
  useEffect(() => { dialog.current?.close(); setError(""); }, [project?._id]);
  const select = (name: string, label: string, options: readonly string[], value?: string) => <label data-source={smartsheetHint(name)}>{label}<select data-source={smartsheetHint(name)} name={name} defaultValue={value || options[0]}>{Array.from(new Set(value ? [value, ...options] : options)).map(option => <option key={option} value={option}>{name === "stage" ? sheetText(option) : option}</option>)}</select></label>;
  return <>
    <button type="button" onClick={() => { setError(""); dialog.current?.showModal(); }}>{buttonLabel || (project ? "Edit project details" : "+ New project")}</button>
    <dialog className="portal-project-dialog" ref={dialog} aria-labelledby={`editor-title-${project?._id || "new"}`} onCancel={event => { if (busy) event.preventDefault(); }} onClick={event => { if (event.target === event.currentTarget && !busy) dialog.current?.close(); }}>
      <div className="portal-project-dialog-body">
        <h2 id={`editor-title-${project?._id || "new"}`}>{project ? "Edit project" : "New project"}</h2>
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
            <fieldset className="portal-form-group"><legend>Project</legend>
              <div className="portal-request-form-grid">
                <label data-source={smartsheetHint("companyId")}>Organization<select data-source={smartsheetHint("companyId")} name="companyId" required defaultValue={project?.companyId || ""} disabled={!!project}><option value="" disabled>Choose an organization</option>{organizations.filter(o => o.type === "company" && o.active).map(o => <option key={o._id} value={o._id}>{o.name}</option>)}</select></label>
                <label data-source={smartsheetHint("name")}>Project name<input data-source={smartsheetHint("name")} name="name" required maxLength={200} defaultValue={project?.name} />{project && titleOf(project) !== project.name && <small>Keep this exactly as it is on the sheet. The portal shows it as &ldquo;{titleOf(project)}&rdquo;.</small>}</label>
                {select("type", "Project type", requestTypes, request?.type)}
                <label data-source={smartsheetHint("location")}>Location<input data-source={smartsheetHint("location")} name="location" required defaultValue={project?.location} /></label>
                <label data-source={smartsheetHint("operatorId")}>Operator<select data-source={smartsheetHint("operatorId")} name="operatorId" defaultValue={project?.operatorId || ""}><option value="">No operator yet</option>{organizations.filter(o => o.type === "operator" && o.active).map(o => <option key={o._id} value={o._id}>{o.name}</option>)}</select></label>
                <label data-source={smartsheetHint("address")}>Address<input data-source={smartsheetHint("address")} name="address" required maxLength={500} defaultValue={project?.address} /></label>
                <label data-source={smartsheetHint("assignedTo")}>SBD owner<input data-source={smartsheetHint("assignedTo")} name="assignedTo" maxLength={200} defaultValue={request?.assignedTo} /></label>
                <label data-source={smartsheetHint("receivedAt")}>Request date<input data-source={smartsheetHint("receivedAt")} name="receivedAt" type="date" required defaultValue={request?.receivedAt || today} /></label>
                <label data-source={smartsheetHint("requestSummary")}>Request / scope<textarea data-source={smartsheetHint("requestSummary")} name="requestSummary" required rows={2} maxLength={2000} defaultValue={request?.summary || project?.summary} /></label>
              <label data-source={smartsheetHint("summary")}>Project summary<textarea data-source={smartsheetHint("summary")} name="summary" rows={2} maxLength={4000} defaultValue={project?.summary} /></label>
              </div>
              {project && <label data-source={smartsheetHint("filesFolder")}>SharePoint folder<input data-source={smartsheetHint("filesFolder")} name="filesFolder" type="url" defaultValue={project.filesFolder || ""} placeholder="Link to this project's folder in Comm - Remodels" /><small>{project.filesFolderAuto ? "Found automatically from the project's name. " : ""}Presentations and project documents in this folder are brought into the portal automatically. Leave empty to let the portal find the folder by itself.</small></label>}
              {project && <label data-source={smartsheetHint("archived")} className="portal-review-confirm"><input data-source={smartsheetHint("archived")} name="archived" type="checkbox" defaultChecked={project.archived} />Archive project (removes external access)</label>}
            </fieldset>
            <fieldset className="portal-form-group"><legend>Status</legend>
              <div className="portal-request-form-grid">
              {request?.sheetStatus
                ? <label data-source={smartsheetHint("request.sheetStatus")}>Current stage<input data-source={smartsheetHint("request.sheetStatus")} readOnly value={sheetText(request.sheetStatus)} /><input type="hidden" name="stage" value={request.stage} /><small>From the Status column in Smartsheet. Change it there.</small></label>
                : select("stage", "Current stage", requestStages, request?.stage)}
                {select("presentation", "Presentation", presentationStages, request?.presentation)}
                <label>Approval<input readOnly value={(project && quotesStatus(project, true)) || "No quote sent"} /><small>Managed in the Quote &amp; approval tab.</small></label>
                {select("paymentDetail", "Payment", paymentStages, project ? paymentLabel(project) : "Not invoiced")}
                {select("orderDetail", "Order", orderStages, project ? orderLabel(project) : "Not ordered")}
                <label data-source={smartsheetHint("install")}>Anticipated installation<input data-source={smartsheetHint("install")} name="install" type="date" defaultValue={project?.install || ""} /></label>
                <label data-source={smartsheetHint("quoteReference")}>Quote reference<input data-source={smartsheetHint("quoteReference")} name="quoteReference" maxLength={100} defaultValue={request?.quoteReference || project?.scopes.map(scope => scope.quote).join(", ")} /></label>
                <label data-source={smartsheetHint("quotedAmount")}>Approved budget · internal (USD)<input data-source={smartsheetHint("quotedAmount")} name="quotedAmount" type="number" min="0" max="10000000000" step="0.01" defaultValue={request?.quotedAmount} /></label>
                <label data-source={smartsheetHint("progressEstimate")}>Progress estimate %<input data-source={smartsheetHint("progressEstimate")} name="progressEstimate" type="number" min="0" max="100" defaultValue={request?.progressEstimate ?? 0} /></label>
              </div>
            </fieldset>
            <fieldset className="portal-form-group"><legend>Contact</legend>
              <div className="portal-request-form-grid">
                <label data-source={smartsheetHint("contactName")}>Client contact<input data-source={smartsheetHint("contactName")} name="contactName" maxLength={200} defaultValue={request?.contactName} /></label>
                <label data-source={smartsheetHint("contactEmail")}>Contact email<input data-source={smartsheetHint("contactEmail")} name="contactEmail" type="email" maxLength={320} defaultValue={request?.contactEmail} /></label>
              </div>
            </fieldset>
            <fieldset className="portal-form-group"><legend>Notes</legend>
              <div className="portal-request-form-grid">
              <label data-source={smartsheetHint("clientNotes")}>Client notes<textarea data-source={smartsheetHint("clientNotes")} name="clientNotes" rows={2} maxLength={4000} defaultValue={request?.clientNotes} /><small>Shown to the client and emailed to them when it changes. On projects linked to Smartsheet, the sheet&apos;s Client Notes column replaces this.</small></label>
              <label data-source={smartsheetHint("notes")}>SBD notes (staff only)<textarea data-source={smartsheetHint("notes")} name="notes" rows={2} maxLength={2000} defaultValue={request?.notes} /><small>Never shown to clients.</small></label>
              </div>
            </fieldset>
          </fieldset>
          <div className="portal-dialog-footer"><button type="button" className="secondary" disabled={busy} onClick={() => dialog.current?.close()}>Cancel</button><button disabled={busy}>{busy ? "Saving…" : project ? "Save changes" : "Add project"}</button></div>
        </form>
      </div>
    </dialog>
  </>;
}
