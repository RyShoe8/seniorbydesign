"use client";
import Image from "next/image";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import type { Actor } from "@/lib/portal/types";
import { placeOf, titleOf } from "@/lib/portal/names";
import { pipelineGroupIndex, projectAction, projectInstall } from "@/lib/portal/requests";
import { smartsheetHint } from "@/lib/smartsheet/field-hints";
import { activityLabel } from "./activity";
import NextStep, { canDoHere, offToDo, type Act, type Done } from "./NextStep";
import { displayDate, type DisplayProject } from "./PortalWorkspace";
import { ProjectSteps } from "./ProjectWork";
import { ManagerPicker, managedBy, useManager } from "./ManagerPicker";

type Props = { projects: DisplayProject[]; staff: boolean; actor: Actor | null; name: (id: string) => string; busy: boolean; act: Act; onChanged: () => Promise<void> | void; onDone: Done };
const href = (project: DisplayProject, section = "") => `/portal/projects/${encodeURIComponent(project._id)}?from=overview${section ? `#${section}` : ""}`;
const finished = (project: DisplayProject) => projectAction(project, false).owner === "none";
const soonest = (a: DisplayProject, b: DisplayProject) =>
  (projectInstall(a) || "9").localeCompare(projectInstall(b) || "9") || titleOf(a).localeCompare(titleOf(b));

/** Shows the first few of a long list and says how many more there are. */
function Some<T>({ items, first, noun, children }: { items: T[]; first: number; noun: string; children: (item: T) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <>
    <ul className="portal-todo-list">{(all ? items : items.slice(0, first)).map(children)}</ul>
    {items.length > first && <button type="button" className="secondary portal-show-all" aria-expanded={all} onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${items.length} ${noun}`}</button>}
  </>;
}

/** The first page. It holds the work itself, not links to it. */
export default function Home(props: Props) {
  return props.staff ? <StaffHome {...props} /> : <ClientHome {...props} />;
}

function ClientHome({ projects, actor, busy, act, onChanged, onDone }: Props) {
  const open = projects.filter((p) => !p.archived);
  const yours = open.filter((p) => projectAction(p, false).owner === "client").sort(soonest);
  return <>
    <header className="portal-hello">
      <div><h1>{yours.length ? yours.length === 1 ? "One thing needs you" : `${yours.length} things need you` : "You're all caught up"}</h1>
        <p>{yours.length ? yours.every((p) => canDoHere(p, false)) ? "You can finish everything on this page." : "Start with the first one below." : "Nothing is needed from you right now. SBD will email you when something is."}</p></div>
      <div className="portal-hello-photo"><Image src="/images/senior-living-newsletter-hero-design-sbd.jpg" alt="" fill priority sizes="(max-width: 760px) 100vw, 420px" /></div>
    </header>
    {yours.length > 0 && <section className="portal-needs" aria-label="What we need from you">{yours.map((p) => {
      const action = projectAction(p, false);
      return <article key={p._id} className="portal-need" data-source-project={p._id}>
        <div><Link className="portal-need-project" href={href(p)}>{titleOf(p)}<span>{placeOf(p)}</span></Link>
          <h2>{action.label}</h2></div>
        <div>{canDoHere(p, false) ? <NextStep project={p} staff={false} actor={actor} busy={busy} act={act} onChanged={onChanged} onDone={onDone} /> : <Link className="portal-link" href={href(p, action.section)}>{action.cta}</Link>}</div>
      </article>;
    })}</section>}
    <section className="portal-all" aria-labelledby="home-projects">
      <h2 id="home-projects">{open.length === 1 ? "Your project" : "Your projects"} <span className="portal-count">{open.length}</span></h2>
      {open.length ? <Some items={[...open].sort((a, b) => Number(finished(a)) - Number(finished(b)) || soonest(a, b))} first={8} noun="projects">{(p) => <li key={p._id} data-source-project={p._id}>
        <Link className="portal-line" href={href(p)}>
          <span className="portal-row-main"><strong>{titleOf(p)}</strong><span>{placeOf(p)}</span></span>
          <span className="portal-line-step"><ProjectSteps project={p} showLabel={false} /><span>{projectAction(p, false).owner === "client" ? <b>Needs you</b> : projectAction(p, false).label}</span></span>
          <span className="portal-line-date">{projectInstall(p) && !finished(p) ? <><small>Estimated install</small>{displayDate(projectInstall(p))}</> : null}</span>
        </Link>
      </li>}</Some> : <p className="portal-empty-copy">Your projects will appear here once SBD adds them.</p>}
    </section>
  </>;
}

function StaffHome({ projects, actor, name, busy, act, onChanged, onDone }: Props) {
  const [manager, setManager] = useManager();
  const active = projects.filter((p) => !p.archived);
  const open = active.filter((p) => managedBy(p, manager, active));
  const yours = open.filter((p) => projectAction(p, true).owner === "sbd" && !offToDo(p));
  const theirs = open.filter((p) => projectAction(p, true).owner === "client").sort(soonest);
  const asked = open.filter((p) => p.openReports?.length).sort(soonest);
  // The same job on several projects is quicker to do in one go. Revisions come first, then the work closest to installing.
  const jobs = [...new Set(yours.map((p) => projectAction(p, true).label))]
    .map((label) => ({ label, items: yours.filter((p) => projectAction(p, true).label === label).sort((a, b) => Number(canDoHere(b, true)) - Number(canDoHere(a, true)) || soonest(a, b)) }))
    .map(({ label, items }) => ({ label, items, rank: projectAction(items[0], true).section === "approvals" ? 99 : Math.max(...items.map(pipelineGroupIndex)) }))
    .sort((a, b) => b.rank - a.rank);
  const today = new Date().toLocaleDateString("en-CA");
  const installs = open.filter((p) => (projectInstall(p) || "") >= today && projectAction(p, true).owner !== "none").sort(soonest);
  return <>
    <div className="portal-work-heading"><div><h1>To do</h1><p>{asked.length || yours.length ? "Most of these can be finished right here." : "Nothing is waiting on your team."}</p></div><ManagerPicker projects={active} value={manager} onChange={setManager} /></div>
    <div className="portal-home-grid">
      <div>{asked.length > 0 && <section className="portal-job" aria-label="Reply to the client">
        <h2>Reply to the client <span className="portal-count">{asked.length}</span></h2>
        <Some items={asked} first={4} noun="projects">{(p) => <li key={p._id} className="portal-job-row" data-source-project={p._id}>
          <Link className="portal-row-main" href={href(p, "activity")}><strong data-source={smartsheetHint("name")}>{titleOf(p)}</strong><span data-source={smartsheetHint("company")}>{name(p.companyId)}</span></Link>
          <div className="portal-job-do"><span>{p.openReports!.map(activityLabel).join(", ")}</span><Link className="portal-link secondary" href={href(p, "activity")}>Read and reply<span className="portal-sr-only"> about {titleOf(p)}</span></Link></div>
        </li>}</Some>
      </section>}
      {jobs.map(({ label, items }) => <section key={label} className="portal-job" aria-label={label}>
        <h2>{label} <span className="portal-count">{items.length}</span></h2>
        <Some items={items} first={4} noun="projects">{(p) => <li key={p._id} className="portal-job-row" data-source-project={p._id}>
          <Link className="portal-row-main" href={href(p, projectAction(p, true).section)}><strong data-source={smartsheetHint("name")}>{titleOf(p)}</strong><span data-source={smartsheetHint("company")}>{name(p.companyId)}</span></Link>
          <div className="portal-job-do">{canDoHere(p, true) ? <NextStep project={p} staff actor={actor} busy={busy} act={act} onChanged={onChanged} onDone={onDone} /> : <Link className="portal-link secondary" href={href(p, projectAction(p, true).section)}>{projectAction(p, true).cta}<span className="portal-sr-only"> for {titleOf(p)}</span></Link>}</div>
        </li>}</Some>
      </section>)}</div>
      <aside>
        <section className="portal-aside"><h2>Waiting on clients <span className="portal-count">{theirs.length}</span></h2>
          {theirs.length ? <Some items={theirs} first={6} noun="projects">{(p) => <li key={p._id} data-source-project={p._id}><Link className="portal-line-small" href={href(p, projectAction(p, true).section)}><strong data-source={smartsheetHint("name")}>{titleOf(p)}</strong><span>{projectAction(p, true).label.replace(/^Waiting for the client to /, "To ").replace(/^Waiting for the (client's )?/, "Their ")}</span></Link></li>}</Some> : <p className="portal-empty-copy">No client decisions are outstanding.</p>}
        </section>
        {installs.length > 0 && <section className="portal-aside"><h2>Next installations</h2>
          <Some items={installs} first={6} noun="installations">{(p) => <li key={p._id} data-source-project={p._id}><Link className="portal-line-small" href={href(p, "orders")}><strong data-source={smartsheetHint("name")}>{titleOf(p)}</strong><span data-source={smartsheetHint("projectInstall")}>{displayDate(projectInstall(p))}</span></Link></li>}</Some>
        </section>}
      </aside>
    </div>
  </>;
}
