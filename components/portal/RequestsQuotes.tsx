"use client";
import { searchName, splitLocation, stateOf, STATES, statesOf, titleOf } from "@/lib/portal/names";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";

import Link from "next/link";

import { useEffect, useState, type FormEvent } from "react";

import type { Actor, Organization } from "@/lib/portal/types";

import type { DisplayProject } from "./PortalWorkspace";

import { ProjectEditor } from "./ProjectEditor";
import { displayDate, StatusBadge } from "./PortalWorkspace";

import { currentScopes, decidingScopes, quoteReady, quoteWord, projectPhase, projectAction, projectInstall, sheetText, pipelineGroups, pipelineGroupIndex, requestTypes } from "@/lib/portal/requests";
import { quoteHistory, quotesStatus, quoteStatus, type HistoryEvent } from "@/lib/portal/quotes";
import { ask } from "./Ask";
import { approveQuote, mayApprove } from "./NextStep";
import { ManagerPicker, managedBy, useManager } from "./ManagerPicker";
import QuoteFiles from "./QuoteFiles";
import { PipelineFilter, ProjectSteps, QuoteRows, QuickInstall, QuickOrder, QuickPhase, QuickStage, WaitingBadge } from "./ProjectWork";

type Workflow = (action: string, data?: Record<string, unknown>) => Promise<unknown> | undefined;

const fields = (event: FormEvent<HTMLFormElement>) => { event.preventDefault(); return Object.fromEntries(new FormData(event.currentTarget)); };

const amount = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);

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
  const [more, setMore] = useState(false), [editing, setEditing] = useState(false);
  const [manager, setManager] = useManager();
  const [state, setState] = useState("");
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
      if (typeof saved.state === "string") setState(saved.state);
      if (typeof saved.waiting === "string") setWaiting(saved.waiting);
      if (typeof saved.type === "string" && mode !== "remodels") setType(saved.type);
    } catch { /* Filters are a convenience; start clear if they can't be read. */ }
    setRestored(true);
  }, [memory, mode]);
  useEffect(() => {
    if (!restored) return;
    try { sessionStorage.setItem(memory, JSON.stringify({ search, company, state, step, waiting, type })); } catch { /* See above. */ }
  }, [restored, memory, search, company, state, step, waiting, type]);
  const requests = mode === "requests", orders = mode === "orders";
  const name = (id: string) => organizations.find(o => o._id === id)?.name || "Organization";
  const active = projects.filter(p => (!p.archived || (staff && mode === "projects" && showArchived)) && (mode !== "remodels" || p.request?.type === "Remodel") && (!staff || managedBy(p, manager, projects)));
  // Work that needs this viewer sorts to the top, then what is waiting on others, then finished projects.
  const urgency = (p: DisplayProject) => { const owner = projectAction(p, staff).owner; return owner === "none" ? 2 : owner === (staff ? "sbd" : "client") ? 0 : 1; };
  const filtered = active
    .filter(p => (!type || p.request?.type === type) && (!company || p.companyId === company) && (!state || stateOf(p) === state) && (!waiting || projectAction(p, staff).owner === waiting) && (!step || pipelineGroups[pipelineGroupIndex(p)]?.id === step) && `${searchName(p)} ${name(p.companyId)} ${p.request?.summary || p.summary} ${p.request?.contactName || ""} ${p.request?.quoteReference || ""} ${p.scopes.map(s => s.quote).join(" ")}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => urgency(a) - urgency(b) || titleOf(a).localeCompare(titleOf(b)));
  const filteredBy = search || company || state || step || waiting || (type && mode !== "remodels");
  const title = requests ? "Requests & Quotes" : orders ? "Orders & Installation" : mode === "remodels" ? "Remodel Portfolio" : "Projects";
  const clear = () => { setSearch(""); setCompany(""); setState(""); setStep(""); setWaiting(""); if (mode !== "remodels") setType(""); };
  const clients = organizations.filter(o => o.type === "company" && active.some(p => p.companyId === o._id));
  const states = [...new Set([...statesOf(active), ...(state ? [state] : [])])];
  const moreInUse = [state, waiting, mode !== "remodels" && type, showArchived].filter(Boolean).length;
  return <>
    <div className="portal-work-heading"><h1>{title}</h1>{!orders && staff && <ProjectEditor organizations={organizations} onSaved={onSaved} />}</div>
    <div className="portal-list-tools">
      <label className="portal-list-search">Find a project<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name, place, organization or quote number" /></label>
      {staff && <ManagerPicker projects={projects.filter(p => !p.archived)} value={manager} onChange={setManager} />}
      {clients.length > 1 && <label>Organization<select value={company} onChange={e => setCompany(e.target.value)}><option value="">All organizations</option>{clients.map(o => <option key={o._id} value={o._id}>{o.name}</option>)}</select></label>}
      <button type="button" className="secondary" aria-expanded={more} aria-controls="more-filters" onClick={() => setMore(!more)}>{more ? "Fewer filters" : `More filters${moreInUse ? ` (${moreInUse} on)` : ""}`}</button>
    </div>
    <div id="more-filters" className="portal-list-tools" hidden={!more}>{(states.length > 1 || state) && <label>State<select value={state} onChange={e => setState(e.target.value)}><option value="">All states</option>{states.map(code => <option key={code} value={code}>{STATES[code]}</option>)}</select></label>}<label>Waiting on<select value={waiting} onChange={e => setWaiting(e.target.value)}><option value="">Anyone</option><option value={staff ? "sbd" : "client"}>{staff ? "Your team" : "You"}</option><option value={staff ? "client" : "sbd"}>{staff ? "Client" : "SBD"}</option><option value="none">Complete</option></select></label><label>Type<select value={type} onChange={e => setType(e.target.value)}><option value="">All types</option>{requestTypes.map(value => <option key={value}>{value}</option>)}</select></label>{staff && mode === "projects" && <label className="portal-archive-filter"><input type="checkbox" checked={showArchived} onChange={event => setShowArchived(event.target.checked)} /> Include archived</label>}</div>
    <PipelineFilter projects={active} value={step} onChange={setStep} />
    <section className="portal-request-pipeline">
      <div className="portal-tracker-meta"><p className="portal-tracker-count" role="status">{filtered.length} {filtered.length === 1 ? "project" : "projects"}{filteredBy ? " matching your filters" : ""}</p>{filteredBy && <button type="button" className="portal-text-button" onClick={clear}>Clear filters</button>}{staff && <button type="button" className="secondary portal-edit-list" aria-pressed={editing} onClick={() => setEditing(!editing)}>{editing ? "Done editing" : "Edit in this list"}</button>}</div>
      {editing && <p className="portal-muted">Changes save as you make them.</p>}
      <div className="portal-tracker-scroll portal-simple-tracker">
        <table className="portal-tracker-table"><caption className="portal-sr-only">Projects, current step, and what happens next</caption>
          <thead><tr><th scope="col">Project</th><th scope="col" className="portal-tracker-state">State</th><th scope="col">Where it is</th><th scope="col">What happens next</th><th scope="col">Install date</th></tr></thead>
          <tbody>{filtered.map(p => {
            const next = projectAction(p, staff);
            const mine = next.owner === (staff ? "sbd" : "client");
            const href = `/portal/projects/${encodeURIComponent(p._id)}?from=${mode}${organizationId ? `&organization=${encodeURIComponent(organizationId)}` : ""}`;
            const references = currentScopes(p).map(s => s.quote).join(" · ") || p.request?.quoteReference;
            const place = splitLocation(p.location).state === stateOf(p) ? splitLocation(p.location).city : p.location;
            return <tr key={p._id} data-source-project={p._id}>
              <td data-label="Project">{clients.length > 1 && <small data-source={smartsheetHint("company")}>{name(p.companyId)}</small>}<Link className="portal-tracker-project" data-source={smartsheetHint("name")} href={href}>{titleOf(p)}</Link><small><span data-source={smartsheetHint("location")}>{place}</span>{references && <>{place && " · "}<span data-source={smartsheetHint("quotes")}>Quote {references}</span></>}</small>{p.archived && <StatusBadge value="Archived" />}</td>
              <td data-label="State">{stateOf(p) && <abbr title={STATES[stateOf(p)]} data-source={smartsheetHint("state")}>{stateOf(p)}</abbr>}</td>
              <td data-label="Where it is">{editing ? <div className="portal-edit-fields"><span>Stage</span><QuickStage project={p} onChanged={onChanged} /><span>Phase</span><QuickPhase project={p} onChanged={onChanged} /><span>Order</span><QuickOrder project={p} onChanged={onChanged} /></div> : <><strong className="portal-stage-name" data-source={smartsheetHint("request.stage")}>{projectPhase(p)}</strong><ProjectSteps project={p} showLabel={false} /></>}</td>
              <td data-label="What happens next"><WaitingBadge project={p} staff={staff} /><p data-source="Portal: Next step is calculated from the project stage and quote approvals.">{next.label}</p>{mine && <Link className="portal-link secondary" href={`${href}#${next.section}`}>{next.cta}<span className="portal-sr-only"> for {titleOf(p)}</span></Link>}</td>
              <td data-label="Install date">{editing ? <QuickInstall project={p} onChanged={onChanged} /> : projectInstall(p) && <span data-source={smartsheetHint("projectInstall")}>{displayDate(projectInstall(p))}</span>}</td>
            </tr>;
          })}{!filtered.length && <tr><td colSpan={5}>No matching projects. Try clearing your search or changing the filters.</td></tr>}</tbody>
        </table>
      </div>
    </section>
  </>;
}

/** A date with no time is shown as written; anything else in the reader's own time. */
const stepDate = (at: string) => at.length === 10 ? displayDate(at) : new Date(at).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
/** Every handoff between SBD and the client, with its date and who has it now. */
function QuoteHistory({ project, events, staff }: { project: DisplayProject; events: HistoryEvent[]; staff: boolean }) {
  const steps = quoteHistory(project, events, staff);
  const next = projectAction(project, staff);
  const names = { sbd: "SBD", client: staff ? "the client" : "you" };
  const last = steps.filter(step => step.with).at(-1);
  const sheetStatus = project.request?.sheetStatus;
  const undated = staff && !project.scopes.length && sheetStatus && /quoted|approv/i.test(sheetStatus) && !steps.some(step => step.sheet);
  return <section className="portal-quote-history" aria-labelledby="quote-history-title">
    <h3 id="quote-history-title">Quote and Approval history</h3>
    {next.owner !== "none" && <p><strong>Now with {names[next.owner]}{last?.at && last.with === next.owner ? ` since ${stepDate(last.at)}` : ""}.</strong> {next.label}.</p>}
    {steps.length > 0 && <ol>{steps.map(step => <li key={step.id}>
      <span className="portal-history-date" tabIndex={step.id === "received" && staff ? 0 : undefined} data-source={step.id === "received" ? smartsheetHint("request.receivedAt") : undefined}>{step.at ? stepDate(step.at) : "Date not recorded"}</span>
      <div><strong>{step.title}</strong>{step.note && <p>&ldquo;{step.note}&rdquo;</p>}{staff && step.by && <small>{step.by}</small>}</div>
      {step.with && <span className="portal-history-with">{step.with === "sbd" ? "Handed to SBD" : staff ? "Handed to the client" : "Handed to you"}</span>}
    </li>)}</ol>}
    {!steps.length && <p>Nothing has been recorded yet.</p>}
    {undated && <p className="portal-muted">Smartsheet says &ldquo;{sheetText(sheetStatus)}&rdquo;, but no quote has been sent from the portal. If it was sent another way, the portal has no date for it.</p>}
  </section>;
}

export function ProjectRequestsQuotes({ project, staff, actor, busy, workflow, events, onChanged = () => {} }: {
  project: DisplayProject; staff: boolean; actor: Actor | null; busy: boolean; workflow: Workflow;
  events: HistoryEvent[];
  onChanged?: () => Promise<void> | void;
}) {
  const isAdminOf = (ids: string[]) => actor?.memberships.some(m => m.active && m.role === "admin" && ids.includes(m.organizationId));
  const canRequest = !staff && isAdminOf([project.companyId, project.operatorId]);
  const canApprove = !staff && mayApprove(project, actor);
  const request = project.request;
  const reference = project.scopes.length ? "" : request?.quoteReference;
  // Many sheet rows have no description, and the project's own name is not one.
  const summary = [request?.summary, project.summary].find(value => value && value.trim().toLowerCase() !== project.name.trim().toLowerCase());

  const resend = async (scope: DisplayProject["scopes"][number]) => {
    const note = await ask({
      title: `Ask for approval of ${quoteWord(scope)} ${scope.quote} again?`,
      detail: "The client gets the same file to review again. To send a different file, use Send to client in the list of quote files.",
      confirm: "Send again",
      reply: { label: "Reason (kept in the project history)" },
    });
    if (note) void workflow("reopen", { quote: scope.quote, note });
  };

  const askFinal = async (scope: DisplayProject["scopes"][number]) => {
    const agreed = await ask({
      title: `Ask for final approval of ${scope.quote}?`,
      detail: "The client gets the same file as the final quote, with nothing changed. To send a different file, use Send to client in the list of quote files.",
      confirm: "Send as final quote",
    });
    if (agreed) void workflow("send-quote", { quote: scope.quote, code: scope.code, documentId: scope.documentId, kind: "final" });
  };

  return <section className="portal-panel portal-requests-detail" id="quotes">
    <div className="portal-section-title"><h2>Quote &amp; approval</h2></div>
    {!project.scopes.length && <p>{staff ? "No quote has been sent to the client yet." : "No quote has been sent yet. SBD will prepare a quote after reviewing the request."}</p>}

    {project.scopes.map(scope => {
      const relevant = !request?.quoteReferences || request.quoteReferences.includes(scope.quote);
      const ready = quoteReady(project, scope);
      const replaced = relevant && scope.approval !== "Approved" && !decidingScopes(project).includes(scope);
      const open = relevant && !replaced, what = quoteWord(scope);
      const document = project.documents.find(d => d.id === scope.documentId && d.category === "Quotes" && !d.historical);
      const asked = scope.changesRequested ? events.find(e => e.action === "request-changes" && e.quote === scope.quote)?.note : "";
      return <article className="portal-quote-card" id={`quote-${scope.quote}`} key={scope.quote}>
        <div className="portal-section-title"><div><h3>{scope.label} · {scope.kind === "budget" ? "First budget" : scope.kind === "final" ? "Final quote" : "Quote"} {scope.quote}</h3><p>Revision {scope.revision}</p></div><StatusBadge value={replaced ? "Replaced by the final quote" : relevant ? quoteStatus(project, scope, staff) : "Earlier quote"} /></div>
        {!relevant && <p className="portal-muted">This quote belongs to an earlier request. {staff ? "Send its file again below if it still applies." : "SBD will send an updated quote if one is needed."}</p>}
        {document && <a data-source={staff && document.sourceLocation ? `SharePoint: ${document.sourceLocation}` : undefined} className="portal-quote-document" href={`/api/portal/documents?project=${encodeURIComponent(project._id)}&document=${encodeURIComponent(document.id)}`} target="_blank" rel="noopener noreferrer">View {what}: {document.name}<span className="portal-sr-only"> (opens in a new tab)</span></a>}
        {open && !ready && <p className="portal-quote-notice">{staff ? `To send this quote, choose its file below and use quote number ${scope.quote}.` : "SBD is preparing this quote. You can approve it here when it is ready."}</p>}
        {open && scope.changesRequested && <p className="portal-quote-notice">{staff ? <>The client asked for changes{asked ? <>: &ldquo;{asked}&rdquo;</> : "."} Send the revised file from the list below.</> : "You asked for changes. SBD will send a revised quote for your review."}</p>}

        {open && ready && scope.approval !== "Approved" && !scope.changesRequested && canApprove && <div className="portal-quote-decision">
          <button disabled={busy} onClick={() => void approveQuote(project, scope, (_, action, data) => workflow(action, data))}>Approve {what}</button>
        </div>}
        {!staff && !canApprove && open && ready && scope.approval !== "Approved" && <p className="portal-muted">An authorized organization administrator{project.operatorApproval ? " or operator administrator" : ""} must approve this {what}.</p>}
        {canRequest && open && ready && !scope.changesRequested && <details><summary>Request changes to this {what}</summary><form key={`changes-${project.version}`} className="portal-request-form" onSubmit={e => { const data = fields(e); void workflow("request-changes", { ...data, quote: scope.quote }); }}><label>Describe the changes<textarea name="note" rows={3} required maxLength={2000} /></label><button disabled={busy}>Send change request to SBD</button></form></details>}
        {staff && open && ready && scope.kind === "budget" && scope.approval === "Approved" && <button type="button" className="secondary" disabled={busy} onClick={() => void askFinal(scope)}>No changes? Send this as the final quote</button>}
        {staff && open && ready && (scope.approval === "Approved" || scope.changesRequested) && <button type="button" className="portal-text-button" disabled={busy} onClick={() => void resend(scope)}>Send the same file for approval again</button>}
      </article>;
    })}

    {staff && <QuoteFiles project={project} onChanged={onChanged} />}

    <QuoteHistory project={project} events={events} staff={staff} />
    <details className="portal-quote-background"><summary>What was requested{project.sheetQuoteRows?.length ? " and quote details" : ""}</summary>
      <dl className="portal-request-summary">
        <div tabIndex={0} data-source={smartsheetHint("requested")}><dt>What was requested</dt><dd>{summary || "No description has been entered."}</dd></div>
        {reference && <div tabIndex={0} data-source={smartsheetHint("request.quoteReference")}><dt>Quote number</dt><dd>{reference}</dd></div>}
        {staff ? request?.quotedAmount !== undefined && <div tabIndex={0} data-source={smartsheetHint("request.quotedAmount")}><dt>Approved budget <small>Staff only</small></dt><dd>{amount(request.quotedAmount)}</dd></div>
          : (project.scopes.length > 0 || reference) && <div><dt>Quoted amount</dt><dd>Available upon request</dd></div>}
      </dl>
      <QuoteRows project={project} staff={staff} />
    </details>
  </section>;
}
