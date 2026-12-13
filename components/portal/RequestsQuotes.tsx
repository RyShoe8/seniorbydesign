"use client";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";

import Link from "next/link";

import { useEffect, useState, type FormEvent } from "react";

import type { Actor, Organization } from "@/lib/portal/types";

import type { DisplayProject } from "./PortalWorkspace";

import { ProjectEditor } from "./ProjectEditor";
import { displayDate, StatusBadge } from "./PortalWorkspace";

import { orderStatusText, currentScopes, quoteReady, approvalState, projectPhase, paymentLabel, orderLabel, projectAction, projectInstall, pipelineGroups, pipelineGroupIndex, requestTypes } from "@/lib/portal/requests";
import { PipelineFilter, ProjectSteps, QuickInstall, QuickOrder, QuickPhase, QuickStage, WaitingBadge } from "./ProjectWork";

type Workflow = (action: string, data?: Record<string, unknown>) => Promise<unknown> | undefined;

const fields = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); return Object.fromEntries(new FormData(event.currentTarget)); };

const amount = (value?: number) => value === undefined ? "Amount not recorded" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);

export function RequestPipeline({ projects, organizations, staff, mode = "requests", onSaved, onChanged, organizationId = "" }: {
  projects: DisplayProject[]; organizations: Organization[]; staff: boolean;
  organizationId?: string;
  mode?: "requests" | "orders" | "projects" | "remodels";
  onSaved: (id: string) => Promise<void> | void;
  /** Refreshes the list after a value is edited in place. */
  onChanged?: () => Promise<void> | void;
}) {
  const [search, setSearch] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const [company, setCompany] = useState("");
  const [step, setStep] = useState("");
  const [waiting, setWaiting] = useState("");
  const [type, setType] = useState(mode === "remodels" ? "Remodel" : "");
  // Coming back from a project should land on the same filtered list.
  const memory = `sbd-project-filters:${mode}`;
  const [restored, setRestored] = useState(false);
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(memory) || "{}");
      if (typeof saved.search === "string") setSearch(saved.search);
      if (typeof saved.company === "string") setCompany(saved.company);
      if (typeof saved.step === "string") setStep(saved.step);
      if (typeof saved.waiting === "string") setWaiting(saved.waiting);
      if (typeof saved.type === "string" && mode !== "remodels") setType(saved.type);
    } catch { /* Filters are a convenience; start clear if they can't be read. */ }
    setRestored(true);
  }, [memory, mode]);
  useEffect(() => {
    if (!restored) return;
    try { sessionStorage.setItem(memory, JSON.stringify({ search, company, step, waiting, type })); } catch { /* See above. */ }
  }, [restored, memory, search, company, step, waiting, type]);
  const requests = mode === "requests", orders = mode === "orders";
  const name = (id: string) => organizations.find(o => o._id === id)?.name || "Company";
  const active = projects.filter(p => (!p.archived || (staff && mode === "projects" && showArchived)) && (mode !== "remodels" || p.request?.type === "Remodel"));
  // Work that needs this viewer sorts to the top, then what is waiting on others, then finished projects.
  const urgency = (p: DisplayProject) => { const owner = projectAction(p, staff).owner; return owner === "none" ? 2 : owner === (staff ? "sbd" : "client") ? 0 : 1; };
  const filtered = active
    .filter(p => (!type || p.request?.type === type) && (!company || p.companyId === company) && (!waiting || projectAction(p, staff).owner === waiting) && (!step || pipelineGroups[pipelineGroupIndex(p)]?.id === step) && `${p.name} ${p.location} ${name(p.companyId)} ${p.request?.summary || p.summary} ${p.request?.contactName || ""} ${p.request?.quoteReference || ""} ${p.scopes.map(s => s.quote).join(" ")}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => urgency(a) - urgency(b) || a.name.localeCompare(b.name));
  const filteredBy = search || company || step || waiting || (type && mode !== "remodels");
  const title = requests ? "Requests & Quotes" : orders ? "Orders & Installation" : mode === "remodels" ? "Remodel Portfolio" : "Projects";
  const clear = () => { setSearch(""); setCompany(""); setStep(""); setWaiting(""); if (mode !== "remodels") setType(""); };
  const clients = organizations.filter(o => o.type === "company" && active.some(p => p.companyId === o._id));
  return <>
    <div className="portal-work-heading"><h1>{title}</h1>{!orders && staff && <ProjectEditor organizations={organizations} onSaved={onSaved} />}</div>
    <PipelineFilter projects={active} value={step} onChange={setStep} />
    <section className="portal-panel portal-request-pipeline">
      <div className="portal-request-filters"><label title={smartsheetHint()} className="portal-filter-search">Search<input title={smartsheetHint()} type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Project, client or quote…" /></label>{clients.length > 1 && <label title={smartsheetHint()}>Client<select title={smartsheetHint()} value={company} onChange={e => setCompany(e.target.value)}><option title={smartsheetHint()} value="">All clients</option>{clients.map(o => <option title={smartsheetHint()} key={o._id} value={o._id}>{o.name}</option>)}</select></label>}<label title={smartsheetHint()}>Waiting on<select title={smartsheetHint()} value={waiting} onChange={e => setWaiting(e.target.value)}><option title={smartsheetHint()} value="">Anyone</option><option title={smartsheetHint()} value={staff ? "sbd" : "client"}>{staff ? "Your team" : "You"}</option><option title={smartsheetHint()} value={staff ? "client" : "sbd"}>{staff ? "Client" : "SBD"}</option><option title={smartsheetHint()} value="none">Complete</option></select></label><label title={smartsheetHint()}>Type<select title={smartsheetHint()} value={type} onChange={e => setType(e.target.value)}><option title={smartsheetHint()} value="">All types</option>{requestTypes.map(value => <option title={smartsheetHint()} key={value}>{value}</option>)}</select></label></div>
      <div className="portal-tracker-meta"><p className="portal-tracker-count" role="status">{filtered.length} {filtered.length === 1 ? "project" : "projects"}{filteredBy ? " matching your filters" : ""}</p>{filteredBy && <button type="button" className="portal-text-button" onClick={clear}>Clear filters</button>}{staff && mode === "projects" && <label title={smartsheetHint()} className="portal-archive-filter"><input title={smartsheetHint()} type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} /> Include archived</label>}</div>
      <div className="portal-tracker-scroll portal-simple-tracker">
        <table className="portal-tracker-table"><caption className="portal-sr-only">Projects, current stage, and next steps</caption>
          <thead><tr><th scope="col">Client / Community</th><th scope="col">Current stage</th><th scope="col">Quotes</th><th scope="col">Order / Installation</th><th scope="col">Next step</th></tr></thead>
          <tbody>{filtered.map(p => {
            const next = projectAction(p, staff);
            const href = `/portal/projects/${encodeURIComponent(p._id)}?from=${mode}${organizationId ? `&organization=${encodeURIComponent(organizationId)}` : ""}`;
            const references = currentScopes(p).map(s => s.quote).join(" · ") || p.request?.quoteReference;
            return <tr key={p._id}>
              <td data-label="Project"><small data-source={smartsheetHint("company")}>{name(p.companyId)}</small><Link className="portal-tracker-project" data-source={smartsheetHint("name")} href={href}>{p.name}</Link><small data-source={smartsheetHint("location")}>{p.location}</small>{p.archived && <StatusBadge value="Archived" />}</td>
              <td data-label="Current stage">{staff ? <><QuickStage project={p} onChanged={onChanged} /><QuickPhase project={p} onChanged={onChanged} /></> : <><strong>{projectPhase(p)}</strong>{p.request?.projectPhase && <small>Phase: {p.request.projectPhase}</small>}</>}<ProjectSteps project={p} showLabel={false} /></td>
              <td data-label="Quotes"><Link data-source={smartsheetHint("request.quoteReference")} href={`${href}#quotes`}>{references ? `Quote ${references}` : "No quote reference recorded"}</Link>{staff && p.request?.quotedAmount !== undefined && <small data-source={smartsheetHint("request.quotedAmount")}>Amount: {amount(p.request.quotedAmount)}</small>}<small data-source={smartsheetHint("approval")}>Approval: {approvalState(p)}</small></td>
              <td data-label="Order / Installation">{staff ? <><QuickOrder project={p} onChanged={onChanged} /><QuickInstall project={p} onChanged={onChanged} /></> : <><span>{orderStatusText(p)}</span><small>Estimated install: {displayDate(projectInstall(p))}</small></>}</td>
              <td data-label="Next step"><WaitingBadge project={p} staff={staff} /><p data-source="Portal: Next step is calculated from the project stage and quote approvals.">{next.label}</p><Link className="portal-link secondary" href={`${href}#${next.section}`}>{next.cta}<span className="portal-sr-only"> for {p.name}</span> →</Link></td>
            </tr>;
          })}{!filtered.length && <tr><td colSpan={5}>No matching projects. Try clearing your search or changing the filters.</td></tr>}</tbody>
        </table>
      </div>
    </section>
  </>;
}

export function ProjectRequestsQuotes({ project, staff, actor, busy, workflow, events, section = "approvals" }: {

  project: DisplayProject; staff: boolean; actor: Actor | null; busy: boolean; workflow: Workflow;
  section?: "quotes" | "approvals";

  events: { _id: string; action: string; email: string; at: string; note: string; resolution?: string }[];

}) {

  const approvals = section === "approvals";
  const [reviewed, setReviewed] = useState<Record<string, boolean>>({});

  const canRequest = staff || actor?.memberships.some(m => m.active && m.role === "admin" && [project.companyId, project.operatorId].includes(m.organizationId));

  const canApprove = !staff && actor?.memberships.some(m => m.active && m.role === "admin" && (m.organizationId === project.companyId || (project.operatorApproval && m.organizationId === project.operatorId)));

  const documents = project.documents.filter(d => d.category === "Quotes" && !d.historical);

  const request = project.request;

  return <section className="portal-panel portal-requests-detail" id={section}>

    <div className="portal-section-title"><div><span className="portal-eyebrow">SCOPE TO APPROVAL</span><h2>{approvals ? "Approvals" : "Request & Quote"}</h2></div><StatusBadge value={approvals ? approvalState(project) : projectPhase(project)} /></div>

    {approvals && <div className="portal-request-steps" aria-label="Request workflow"><span>1. Request &amp; scope</span><span>2. SBD prepares quote</span><span>3. Review document</span><span>4. Approve or request changes</span></div>}

    {!approvals && <dl className="portal-request-summary">

      <div tabIndex={0} data-source={smartsheetHint("request.summary")}><dt>Request summary</dt><dd>{request?.summary || project.summary || "No request recorded yet."}</dd></div>

      <div tabIndex={0} data-source={smartsheetHint("request.receivedAt")}><dt>Date received</dt><dd>{request ? displayDate(request.receivedAt) : "Not recorded"}</dd></div>

      <div tabIndex={0} data-source={smartsheetHint("request.quoteReference")}><dt>Quote reference</dt><dd>{project.scopes.map(scope => scope.quote).join(" · ") || request?.quoteReference || "Not started"}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("request.quotedAmount")}><dt>Quoted amount</dt><dd>{staff ? amount(request?.quotedAmount) : "Available upon request"}</dd></div>
      <div tabIndex={0} data-source={smartsheetHint("request.stage")}><dt>Stage</dt><dd>{projectPhase(project)}</dd></div>

      <div tabIndex={0} data-source={smartsheetHint("request.assignedTo")}><dt>Assigned to</dt><dd>{request?.assignedTo || "Unassigned"}</dd></div>

      <div tabIndex={0} data-source={smartsheetHint("presentation")}><dt>Presentation</dt><dd>{request?.presentation || "Not recorded"}</dd></div>



    </dl>}

    <h3 className="portal-quotes-title">{approvals ? "Approval Queue" : "Quote references"}</h3>
    {project.scopes.length > 0 && <div className="portal-tracker-scroll" role="region" aria-label="Quote review queue" tabIndex={0}><table className="portal-tracker-table portal-quote-table"><thead><tr><th scope="col">Scope / Quote</th><th scope="col">Revision</th><th scope="col">Presentation</th><th scope="col">Current document</th><th scope="col">Decision</th><th scope="col">Next step</th></tr></thead><tbody>{project.scopes.map(scope => {
      const document = documents.find(d => d.id === scope.documentId);
      return <tr key={scope.quote}><td data-label="Scope / Quote"><strong>{scope.label}</strong><small>Quote {scope.quote}</small></td><td data-label="Revision">{scope.revision}</td><td data-label="Presentation">{request?.presentation || "Not recorded"}</td><td data-label="Current document">{document ? <a data-source={staff && document.sourceLocation ? `SharePoint: ${document.sourceLocation}` : undefined} href={`/api/portal/documents?project=${encodeURIComponent(project._id)}&document=${encodeURIComponent(document.id)}`} target="_blank" rel="noopener noreferrer">{document.name}</a> : "SBD confirmation needed"}</td><td data-label="Decision"><StatusBadge value={scope.changesRequested ? "Changes Requested" : scope.approval} /></td><td data-label="Next step"><a className="portal-link secondary" href={approvals ? `#quote-${encodeURIComponent(scope.quote)}` : "#approvals"}>{staff ? "Manage review" : "Review quote"}</a></td></tr>;
    })}</tbody></table></div>}

    {!project.scopes.length && <p>No quote has been published yet. SBD will prepare a quote after reviewing the request.</p>}

    {approvals && project.scopes.map(scope => {

      const relevant = !request?.quoteReferences || request.quoteReferences.includes(scope.quote);
      const ready = quoteReady(project, scope);

      const document = documents.find(d => d.id === scope.documentId);

      const reviewKey = `${scope.quote}-${scope.revision}-${scope.documentId}`;

      return <article className="portal-quote-card" id={`quote-${scope.quote}`} key={scope.quote}>

        <div className="portal-section-title"><div><h3>{scope.label} · Quote {scope.quote}</h3><p>Revision {scope.revision}</p></div><StatusBadge value={scope.changesRequested ? "Changes Requested" : scope.approval} /></div>

        {!relevant && <p className="portal-muted">This quote belongs to an earlier scope. SBD must publish it for the current request before a new approval can be recorded.</p>}
        {document && <a data-source={staff && document.sourceLocation ? `SharePoint: ${document.sourceLocation}` : undefined} className="portal-quote-document" href={`/api/portal/documents?project=${encodeURIComponent(project._id)}&document=${encodeURIComponent(document.id)}`} target="_blank" rel="noopener noreferrer">View quote: {document.name}<span className="portal-sr-only"> (opens in a new tab)</span></a>}

        {!ready && <p className="portal-quote-notice">{staff ? "Confirm a current, fixed quote document below to enable client approval." : "SBD is confirming the current quote document. Online approval will be available when it is ready."}</p>}

        {scope.changesRequested && <p className="portal-quote-notice">Changes have been requested. SBD must publish a revised quote or explicitly return the current revision for review before it can be approved.</p>}

        {relevant && ready && scope.approval !== "Approved" && !scope.changesRequested && canApprove && <div className="portal-quote-decision">

          <label title={smartsheetHint()} className="portal-review-confirm"><input title={smartsheetHint()} type="checkbox" checked={!!reviewed[reviewKey]} onChange={e => setReviewed({ ...reviewed, [reviewKey]: e.target.checked })} />I have reviewed quote {scope.quote}, revision {scope.revision}, and its current document.</label>

          <button disabled={busy || !reviewed[reviewKey]} onClick={() => { if (confirm(`Approve quote ${scope.quote}, revision ${scope.revision}? This decision will be recorded with your account.`)) void workflow("approve", { quote: scope.quote, revision: scope.revision }); }}>Approve quote</button>

        </div>}

        {!staff && !canApprove && scope.approval !== "Approved" && <p className="portal-muted">An authorized company administrator{project.operatorApproval ? " or operator administrator" : ""} must approve this quote.</p>}

        {!staff && canRequest && !scope.changesRequested && <details><summary>Request changes to this quote</summary><form key={`changes-${project.version}`} className="portal-request-form" onSubmit={e => { const data = fields(e); void workflow("request-changes", { ...data, quote: scope.quote }); }}><label title={smartsheetHint()}>Describe the changes<textarea title={smartsheetHint()} name="note" rows={3} required maxLength={2000} /></label><button disabled={busy}>Send change request to SBD</button></form></details>}

        {staff && <details className="portal-request-editor"><summary>{ready ? "Publish a revised quote" : "Confirm quote document"}</summary><form key={`quote-${project.version}`} className="portal-request-form" onSubmit={e => { const data = fields(e); void workflow("bind-quote", { quote: scope.quote, documentId: data.documentId, note: data.note, confirmStableRevision: data.stable === "on" }); }}>

          <label title={smartsheetHint()}>Current quote document<select title={smartsheetHint()} name="documentId" required defaultValue=""><option title={smartsheetHint()} value="" disabled>Choose a current document</option>{documents.filter(d => !scope.revisionConfirmed || d.id !== scope.documentId).map(d => <option title={smartsheetHint()} key={d.id} value={d.id}>{d.name}</option>)}</select></label>

          <label title={smartsheetHint()} className="portal-review-confirm"><input title={smartsheetHint()} name="stable" type="checkbox" required />This document link identifies a fixed revision.</label>

          <label title={smartsheetHint()}>Revision / response note<textarea title={smartsheetHint()} name="note" required rows={2} maxLength={2000} /></label>

          <p className="portal-muted">Publishing resets approval and sends this revision back to the client for review.</p>

          <button disabled={busy || !documents.length}>Publish quote for client review</button>

        </form></details>}

        {staff && (scope.approval === "Approved" || scope.changesRequested) && <details><summary>Return the same revision for review</summary><form className="portal-request-form" onSubmit={e => { const data = fields(e); void workflow("reopen", { quote: scope.quote, note: data.note }); }}><label title={smartsheetHint()}>Reason / response to requested changes<textarea title={smartsheetHint()} name="note" required rows={2} maxLength={2000} /></label><button className="secondary" disabled={busy}>Reopen for client review</button></form></details>}

      </article>;

    })}

    <details className="portal-request-history"><summary>Request &amp; quote history</summary>

      {events.filter(e => ["submit-request", "update-request", "add-quote", "add-quote-document", "bind-quote", "approve", "request-changes", "reopen", "resolve-report"].includes(e.action)).map(e => <div className="portal-row" key={e._id}><div><strong>{e.action.replaceAll("-", " ")}</strong><p>{e.note}</p><small>{e.email} · {new Date(e.at).toLocaleString()}{e.resolution ? ` · ${e.resolution}` : ""}</small></div></div>)}

      {!events.some(e => ["submit-request", "update-request", "add-quote", "add-quote-document", "bind-quote", "approve", "request-changes", "reopen", "resolve-report"].includes(e.action)) && <p>No request or quote decisions recorded yet.</p>}

    </details>

    {staff && <details className="portal-request-editor"><summary>Attach a quote document</summary><form key={`document-${project.version}`} className="portal-request-form" onSubmit={e => { const data = fields(e); void workflow("add-quote-document", data); }}>

      <label title={smartsheetHint()}>Document name<input title={smartsheetHint()} name="name" maxLength={300} placeholder="Quote 747 · Revision 2.pdf" required /></label>

      <label title={smartsheetHint()}>Fixed SharePoint document link<input title={smartsheetHint()} name="url" type="url" maxLength={4096} placeholder="https://seniorbydesign.sharepoint.com/…" required /></label>

      <label title={smartsheetHint()}>Document note<input title={smartsheetHint()} name="note" maxLength={2000} required /></label>

      <p className="portal-muted">Attach the fixed revision link, then publish it for client review. Existing approvals remain unchanged until the new revision is published.</p>

      <button disabled={busy}>Attach document</button>

    </form></details>}

    {staff && <details className="portal-request-editor"><summary>Add a quote</summary><form key={`new-quote-${project.version}`} className="portal-request-form" onSubmit={e => { const data = fields(e); void workflow("add-quote", { ...data, confirmStableRevision: data.stable === "on" }); }}>

      <div className="portal-request-form-grid"><label title={smartsheetHint()}>Quote reference<input title={smartsheetHint()} name="quote" maxLength={100} required /></label><label title={smartsheetHint()}>Care type / scope code<input title={smartsheetHint()} name="code" maxLength={40} placeholder="MC" required /></label></div>

      <label title={smartsheetHint()}>Scope label<input title={smartsheetHint()} name="label" maxLength={200} placeholder="Memory Care" required /></label>

      <label title={smartsheetHint()}>Quote document<select title={smartsheetHint()} name="documentId" required defaultValue=""><option title={smartsheetHint()} value="" disabled>Choose a current document</option>{documents.map(d => <option title={smartsheetHint()} key={d.id} value={d.id}>{d.name}</option>)}</select></label>

      {!documents.length && <p>Attach a quote document above before publishing a quote.</p>}

      <label title={smartsheetHint()} className="portal-review-confirm"><input title={smartsheetHint()} name="stable" type="checkbox" required />This document link identifies a fixed revision.</label>

      <label title={smartsheetHint()}>Quote note<textarea title={smartsheetHint()} name="note" required rows={2} maxLength={2000} /></label><button disabled={busy || !documents.length}>Publish new quote</button>

    </form></details>}

  </section>;

}
