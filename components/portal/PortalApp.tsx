"use client";
import { placeOf, stateOf, STATES, titleOf } from "@/lib/portal/names";
import { columnHint, smartsheetHint } from "@/lib/smartsheet/field-hints";
import {
  PortalShell,
  FileLibrary,
  displayDate,
  type DisplayProject,
} from "./PortalWorkspace";
import { Fragment, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ProjectRequestsQuotes, RequestPipeline } from "./RequestsQuotes";
import { ProjectEditor } from "./ProjectEditor";
import OrganizationDirectory, { organizationsHref } from "./OrganizationDirectory";
import SmartsheetPanel from "./SmartsheetPanel";
import QuickBooksPanel from "./QuickBooksPanel";
import AccountSettings from "./AccountSettings";
import ProjectFiles from "./ProjectFiles";
import PhotoSpaces from "./PhotoSpaces";
import { ProjectPeople } from "./OrganizationDirectory";
import SourceTooltip from "./SourceTooltip";
import { activityLabel, resolutionLabel } from "./activity";
import { ask } from "./Ask";
import FileIngest from "./FileIngest";
import SharedFiles from "./SharedFiles";
import { projectSections, sectionFromHash, type ProjectSection } from "./sections";
import Section from "./ProjectSection";
import Home from "./Home";
import NextStep, { canDoHere, offToDo, type Act, type Done } from "./NextStep";
import { quoteFiles, quotesStatus } from "@/lib/portal/quotes";
import Link from "next/link";

import { ProjectSteps, WaitingBadge } from "./ProjectWork";
import { ProjectOperations, ReportReply } from "./ProjectWorkflow";
import { needsDecision, needsRevision, orderLabel, paymentLabel, projectAction, projectInstall } from "@/lib/portal/requests";
import { ProjectMilestones } from "./ProjectMilestones";
import { signOut } from "next-auth/react";
import type {
  Actor,
  Organization,
  Membership,
  Project,
} from "@/lib/portal/types";
import "./portal.css";
import "./portal-work.css";
import "./organization-access.css";
import "@/components/brand/workspace-theme.css";
import "./portal-hotel.css";
import "./portal-simple.css";


type ViewProject = DisplayProject;
type Preview = {
  id: string;
  changes: {
    name: string;
    action: string;
    company: string;
    operator: string;
  }[];
  warnings: string[];
  newOrganizations: string[];
  documents: number;
};
async function api(path: string, data?: unknown) {
  const res = await fetch(
    `/api/portal/${path}`,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : { cache: "no-store" },
  );
  const value = await res.json();
  if (!res.ok) throw new Error(value.error || "Request failed");
  return value;
}
export default function PortalApp({
  management = false,
}: {
  management?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const organizationQuery = searchParams.get("organization") || "";
  const route = pathname.split("/").slice(2).map(decodeURIComponent);
  const createKind = route[1] || "project";
  const createMethod = route[2] || "";
  const [projects, setProjects] = useState<ViewProject[]>([]),
    [organizations, setOrganizations] = useState<Organization[]>([]),
    [actor, setActor] = useState<Actor | null>(null),
    [members, setMembers] = useState<Membership[]>([]);
  const [tab, setTab] = useState(route[0] || "overview"),
    [selected, setSelected] = useState(route[0] === "projects" ? route[1] || "" : ""),
    [search, setSearch] = useState(""),
    [org, setOrg] = useState(""),
    [message, setMessage] = useState(""),
    [notice, setNotice] = useState(""),
    [undo, setUndo] = useState<Parameters<Done>[1]>(),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [detailOrigin, setDetailOrigin] = useState("projects");
  const [openSections, setOpenSections] = useState<ProjectSection[] | null>(null);
  const [detailTarget, setDetailTarget] = useState("");
  useEffect(() => {
    const readSection = (event?: Event) => {
      const hash = decodeURIComponent(window.location.hash.slice(1));
      const { section, target } = sectionFromHash(hash);
      setOpenSections(hash ? (current) => [...new Set([...(current || []), section])] : null);
      // Arriving from another page starts at the top, where the next step is. A link inside the page goes to its part.
      setDetailTarget(hash ? target || (event ? `section-${section}` : "") : "");
    };
    readSection();
    window.addEventListener("hashchange", readSection);
    window.addEventListener("popstate", readSection);
    return () => { window.removeEventListener("hashchange", readSection); window.removeEventListener("popstate", readSection); };
  }, [selected]);
  const importing = tab === "create" && createMethod === "import" && createKind !== "company";
  useEffect(() => {
    const parts = pathname.split("/").slice(2).map(decodeURIComponent);
    setTab(parts[0] === "imports" ? "create" : parts[0] || "overview");
    setSelected(parts[0] === "projects" ? parts[1] || "" : "");
    const query = new URLSearchParams(window.location.search);
    setOrg(organizationQuery);
    const origin = query.get("from") || "projects";
    setDetailOrigin(["overview", "projects", "remodels", "requests", "approvals", "orders", "organizations", "documents"].includes(origin) ? origin : "projects");
  }, [pathname, organizationQuery]);
  const [history, setHistory] = useState<
    {
      _id: string;
      createdAt: string;
      rolledBack?: boolean;
      changes: { name: string }[];
    }[]
  >([]);
  const [preview, setPreview] = useState<Preview | null>(null),
    [source, setSource] = useState("");
  useEffect(() => {
    setSource("");
    setPreview(null);
  }, [pathname, organizationQuery]);
  const [events, setEvents] = useState<
    {
      _id: string;
      action: string;
      email: string;
      at: string;
      note: string;
      resolution?: string;
    }[]
  >([]);
  const [invitations, setInvitations] = useState<
    {
      email: string;
      organizationId: string;
      role: string;
      projectIds?: string[];
      delivery: string;
      expiresAt: string;
    }[]
  >([]);
  const refreshing = useRef(false);
  const hasDraft = useRef(false);
  const loaded = useRef<ViewProject[]>([]);
  const staff = actor?.role === "admin" || actor?.role === "team";
  const load = useCallback(async () => {
    hasDraft.current = false;
    const [p, o] = await Promise.all([api("projects"), api("organizations")]);
    setProjects(p.projects);
    loaded.current = p.projects;
    setActor(p.actor);
    setOrganizations([
      ...new Map<string, Organization>(
        [...p.organizations, ...o.organizations].map(
          (organization: Organization) => [organization._id, organization],
        ),
      ).values(),
    ]);
    setMembers(o.members);
    setInvitations(o.invitations);
  }, []);
  useEffect(() => {
    load()
      .catch((e) => setMessage(e.message))
      .finally(() => setLoading(false));
  }, [load]);
  useEffect(() => {
    const refresh = async () => {
      // Keep edits intact: forms use project versions as keys.
      if (document.visibilityState !== "visible" || busy || refreshing.current || hasDraft.current ||
          document.querySelector("dialog[open]") ||
          document.activeElement?.closest("input, textarea, select, [contenteditable=true]")) return;
      refreshing.current = true;
      try {
        const data = await api("projects");
        setProjects(current => JSON.stringify(current) === JSON.stringify(data.projects) ? current : data.projects);
      } catch { /* Keep the last good view; the next refresh retries. */ }
      finally { refreshing.current = false; }
    };
    const markDraft = (event: Event) => {
      if ((event.target as HTMLElement)?.closest("form:not([data-ask])")) hasDraft.current = true;
    };
    const onFocus = () => { void refresh(); };
    document.addEventListener("input", markDraft);
    document.addEventListener("change", markDraft);
    const timer = window.setInterval(onFocus, 30000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => { document.removeEventListener("input", markDraft); document.removeEventListener("change", markDraft); window.clearInterval(timer); window.removeEventListener("focus", onFocus); document.removeEventListener("visibilitychange", onFocus); };
  }, [busy]);
  useEffect(() => { hasDraft.current = false; }, [pathname]);
  useEffect(() => {
    if (importing && staff)
      api("imports")
        .then(setHistory)
        .catch((e) => setMessage(e.message));
  }, [importing, staff, projects]);
  useEffect(() => {
    if (selected)
      api(`workflow?project=${encodeURIComponent(selected)}`)
        .then(setEvents)
        .catch((e) => setMessage(e.message));
  }, [selected, projects]);
  /** Resolves to false when the work failed, so a form can keep what was typed. */
  async function run(fn: () => Promise<unknown>, done = "") {
    setBusy(true);
    setMessage("");
    setNotice("");
    setUndo(undefined);
    try {
      await fn();
      await load();
      setNotice(done);
      return true;
    } catch (e) {
      setMessage(e instanceof Error ? e.message : "Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }
  let importRows: {
    index: number;
    companyIndex?: number;
    name: string;
    payment: string;
    company: string;
    companyId: string;
    operator: string;
  }[] = [];
  try {
    const raw = JSON.parse(source);
    if (Array.isArray(raw))
      importRows = raw.map((r, index) => ({
        index,
        name: r.name || "",
        payment: r.payment || "",
        company: r.companyName || "",
        companyId: r.companyId || "",
        operator: typeof r.operator === "string" ? r.operator : "",
      }));
    else if (Array.isArray(raw.companies))
      importRows = raw.companies.flatMap(
        (
          c: {
            companyname: string;
            companyid: string;
            projects: {
              name: string;
              payment: string;
              operator: { operatorname: string };
            }[];
          },
          companyIndex: number,
        ) =>
          c.projects.map((r, index) => ({
            index,
            companyIndex,
            name: r.name || "",
            payment: r.payment || "",
            company: c.companyname || "",
            companyId: c.companyid || "",
            operator: r.operator?.operatorname || "",
          })),
      );
  } catch {}
  function correctImport(
    row: (typeof importRows)[number],
    field: string,
    value: string,
  ) {
    try {
      const raw = JSON.parse(source);
      if (Array.isArray(raw)) {
        if (field === "company" || field === "companyId") {
          for (const r of raw)
            if (r.companyId === row.companyId)
              r[field === "company" ? "companyName" : "companyId"] = value;
        } else raw[row.index][field] = value;
      } else {
        const c = raw.companies[row.companyIndex!];
        if (field === "company") c.companyname = value;
        else if (field === "companyId") c.companyid = value;
        else if (field === "operator")
          c.projects[row.index].operator.operatorname = value;
        else c.projects[row.index][field] = value;
      }
      setSource(JSON.stringify(raw, null, 2));
      setPreview(null);
    } catch {
      setMessage("The file contents are not valid. Undo the last edit and try again.");
    }
  }
  const project = projects.find((p) => p._id === selected);
  const shown = project?._id;
  useEffect(() => {
    if (shown && detailTarget) document.getElementById(detailTarget)?.scrollIntoView({ block: "start" });
  }, [shown, openSections, detailTarget]);
  // Only an operator can be missing: every project has an organization.
  const name = (id: string) => !id ? "No operator" :
    organizations.find((o) => o._id === id)?.name || id.split(":")[1];
  const canManage = (id: string) =>
    staff ||
    actor?.memberships.some(
      (m) => m.organizationId === id && m.role === "admin" && !m.projectIds,
    );
  const manageable = organizations.filter((o) => canManage(o._id));
  const canAccessAccountTeam = staff || manageable.length > 0;
  const directory = {organizations:manageable,members,invitations,projects,staff,actorId:actor?.id||"",reload:load,send:(data:unknown)=>api("organizations",data)};
  useEffect(() => { setNotice(""); }, [pathname]);
  // Approvals are decided on the first page now. Old links and bookmarks still arrive here.
  useEffect(() => {
    if (tab === "approvals") router.replace("/portal/overview");
  }, [tab, router]);
  useEffect(() => {
    if (!loading && tab === "organizations" && !canAccessAccountTeam) {
      router.replace("/portal/overview");
    }
  }, [loading, tab, canAccessAccountTeam, router]);
  const done: Record<string, string> = {
    "restore-quote-file": "The quote file is back on the list.",
    approve: "Quote approved. SBD has been told.",
    "request-changes": "Your changes were sent to SBD.",
  };
  const act: Act = (target, action, extra = {}) =>
    run(() =>
      api("workflow", {
        projectId: target._id,
        version: target.version,
        eventId: crypto.randomUUID(),
        action,
        ...extra,
      }), done[action]);
  const finished: Done = (message, takeBack) => { setNotice(message); setUndo(takeBack); };
  const undone = undo && projects.find((p) => p._id === undo.project);
  const workflow = (action: string, extra: Record<string, unknown> = {}) => project ? act(project, action, extra) : undefined;
  const staffNotes = [...new Set([project?.request?.internalNotes, project?.request?.notes].filter((note): note is string => Boolean(note)))];
  async function projectSaved(id: string) {
    await load();
    if (!loaded.current.some((saved) => saved._id === id)) {
      setMessage("Saved. The project will show in the portal once Portal Visible is ticked on its Smartsheet row, with the same community name and owner.");
      return;
    }
    const origin = selected ? detailOrigin : ["projects", "remodels", "requests", "approvals", "orders"].includes(tab) ? tab : "projects";
    const account = selected && origin === "organizations" ? searchParams.get("account") : "";
    router.push(`/portal/projects/${encodeURIComponent(id)}?from=${origin}${account ? `&account=${encodeURIComponent(account)}` : ""}`);
  }
  const navigation = [
    ["overview", staff ? "To do" : "Home"],
    ["projects", "Projects"],
    ["documents", "Files"],
    ...(canAccessAccountTeam ? [["organizations", "Organizations"]] : []),
    ...(staff
      ? [
          ["smartsheet", "Smartsheet sync", "Connections"],
          ["quickbooks", "QuickBooks invoices", "Connections"],
        ]
      : []),
  ];
  const scopedProjects = org ? projects.filter(p => [p.companyId, p.operatorId].includes(org)) : projects;
  const scopeQuery = org ? `organization=${encodeURIComponent(org)}` : "";
  const changeOrganization = (id: string) => {
    setOrg(id);
    setSearch("");
    const query = new URLSearchParams(window.location.search);
    if (id) query.set("organization", id); else query.delete("organization");
    router.replace(`${pathname}${query.size ? `?${query}` : ""}`, { scroll: false });
  };
  const navigate = (key: string) => {
    router.push(`/portal/${key}${scopeQuery && ["overview", "projects", "remodels", "requests", "approvals", "orders", "documents"].includes(key) ? `?${scopeQuery}` : ""}`);
    setSearch("");
  };
  return (
    <PortalShell
      tab={selected ? detailOrigin : tab}
      title={
        project
          ? titleOf(project)
          : tab === "create" ? "Add new" : tab === "account" ? "Account settings" : navigation.find((n) => n[0] === tab)?.[1] || "Home"
      }
      email={actor?.email || ""}
      organization={
        staff
          ? "Senior By Design"
          : manageable[0]?.name || organizations[0]?.name || "Your workspace"
      }
      navigation={navigation}
      navigate={navigate}
      signOut={() => signOut({ callbackUrl: "/account/login" })}
      staff={staff}
      projects={projects}
      name={name}
      badges={{
        overview: projects.filter((p) => !p.archived && projectAction(p, staff).owner === (staff ? "sbd" : "client") && !(staff && offToDo(p))).length,
      }}
    >
      {((staff && ["create", "smartsheet", "quickbooks"].includes(tab)) || (tab === "organizations" && canAccessAccountTeam)) && (
        <div className="portal-page-heading">
          <div>
            {staff && <span className="portal-eyebrow">WORKSPACE MANAGEMENT</span>}
            <h1>{tab === "create" ? "Add new" : navigation.find((n) => n[0] === tab)?.[1]}</h1>
            <p>
              {tab === "create"
                ? "Create a project, an organization or an operator."
                : tab === "smartsheet"
                  ? "Project details come from Smartsheet and files come from SharePoint. Check here that both are up to date."
                : tab === "quickbooks"
                  ? "Payment statuses update by themselves as invoices are sent and paid."
                : "Find any organization, operator or project, and choose who can see what."}
            </p>
          </div>
        </div>
      )}
      {staff && tab === "smartsheet" && <SmartsheetPanel admin={actor?.role === "admin"} onSynced={load} />}
      {staff && tab === "quickbooks" && <QuickBooksPanel admin={actor?.role === "admin"} onChanged={load} />}
      {staff && tab === "create" && (
        <nav className="portal-create-choices" aria-label="What to add">
          {[
            ["project", "scratch", "New project", "Add a project by hand."],
            ["company", "scratch", "New organization or operator", "Add one so you can invite its people."],
          ].map(([kind, method, label, detail]) => (
            <Link key={label} href={`/portal/create/${kind}/${method}`} aria-current={createKind === kind && createMethod === method ? "page" : undefined}>
              <strong>{label}</strong><span>{detail}</span>
            </Link>
          ))}
        </nav>
      )}
      {staff && tab === "create" && <p className="portal-muted">Have an export file? <Link href="/portal/create/project/import">Import projects</Link> or <Link href="/portal/create/company/import">an organization</Link> from it.</p>}
      {staff && tab === "create" && createKind === "project" && createMethod === "scratch" && <section className="portal-panel"><h2>New project</h2><p>Add the project, its request, status and contact. The project shows in the portal once Portal Visible is ticked on its Smartsheet row.</p><ProjectEditor organizations={organizations} onSaved={projectSaved} buttonLabel="Create project" /></section>}
      {staff && tab === "create" && createKind === "company" && createMethod === "import" && (
        <section className="portal-panel">
          <h2>Import an organization</h2>
          <p>Choose the export file, then check the name before creating the organization.</p>
          <input type="file" aria-label="Organization file" accept=".json,application/json" onChange={async e => {
            const file = e.target.files?.[0];
            if (!file) return;
            try {
              if (file.size > 1_500_000) throw new Error("Choose a file smaller than 1.5 MB");
              const value = JSON.parse(await file.text());
              const company = value.companies?.[0] || value;
              if (value.companies?.length > 1) throw new Error("Import one organization at a time.");
              const name = company.name || company.companyname;
              const slug = company.slug || company.companyid;
              if (typeof name !== "string" || typeof slug !== "string") throw new Error("This file doesn't contain an organization name and ID.");
              setSource(JSON.stringify({ name, slug }));
              setMessage("");
            } catch (error) { setSource(""); setMessage(error instanceof Error ? error.message : "This file could not be read"); }
          }} />
          {source && (() => {
            let company: { name: string; slug: string };
            try { company = JSON.parse(source); } catch { return null; }
            if (!company.name || !company.slug) return null;
            return <form key={source} onSubmit={e => {
              e.preventDefault();
              const fields = Object.fromEntries(new FormData(e.currentTarget));
              run(async () => { await api("organizations", { action: "create", type: "company", ...fields }); setSource(""); router.push("/portal/organizations"); });
            }}>
              <label>Organization name<input name="name" defaultValue={company.name} required /></label>
              <label>Organization ID<input name="slug" defaultValue={company.slug} pattern="[a-z0-9]+(-[a-z0-9]+)*" required /></label>
              <button disabled={busy}>Confirm and create organization</button>
            </form>;
          })()}
        </section>
      )}
      {notice && <p className="portal-notice" role="status">{notice}{undo && undone && <> <button type="button" className="portal-text-button" disabled={busy} onClick={() => void act(undone, undo.action, undo.data)}>Undo</button></>}</p>}
      {message && (
        <div className="portal-alert portal-status-message" role="status">
          <span>{message}</span>
          <button className="secondary" onClick={() => run(load)}>
            Retry
          </button>
        </div>
      )}
      {staff && <SourceTooltip projects={projects} />}
      {loading && tab !== "account" && <p>Loading your workspace…</p>}
      {!loading && org && ["overview", "projects", "remodels", "requests", "orders"].includes(tab) && <p className="portal-alert" role="status">Viewing {name(org)} · {scopedProjects.filter(p => !p.archived).length} projects <button className="secondary" onClick={() => changeOrganization("")}>View all projects</button></p>}
      {!loading && !selected && ["requests", "orders", "projects", "remodels"].includes(tab) && <RequestPipeline key={tab} mode={tab as "requests" | "orders" | "projects" | "remodels"} projects={scopedProjects} organizations={organizations} organizationId={org} staff={staff} onSaved={projectSaved} onChanged={load} />}
      {!loading && tab === "overview" && <Home projects={scopedProjects} staff={staff} actor={actor} name={name} busy={busy} act={act} onChanged={load} onDone={finished} />}
      {!loading && !selected && tab === "documents" && <FileLibrary staff={staff} projects={projects} organizations={organizations} search={search} setSearch={setSearch} org={org} setOrg={changeOrganization} />}
      {!loading && selected && !project && <div className="portal-panel"><h2>Project unavailable</h2><p>This project could not be found or you do not have access.</p><button onClick={() => navigate("projects")}>Back to projects</button></div>}
      {project && tab === "projects" && (
        <div className="portal-project-detail" data-source-project={project._id}>
          <button className="portal-text-button portal-back" onClick={() => detailOrigin === "organizations" ? router.push(organizationsHref(searchParams.get("account") || "", "Projects")) : navigate(detailOrigin)}>
            ← {detailOrigin === "projects" ? "All projects" : navigation.find(([key]) => key === detailOrigin)?.[1] || "Back"}
          </button>
          <div className="portal-work-heading portal-detail-title">
            <div>
              <h1 data-source={smartsheetHint("name")}>{titleOf(project)}</h1>
              <p><span data-source={smartsheetHint("company")}>{name(project.companyId)}</span> · <span data-source={smartsheetHint("place")}>{placeOf(project)}</span> · <span data-source={smartsheetHint("type")}>{project.request?.type || "Project"}</span></p>
            </div>
            {staff && <ProjectEditor project={project} organizations={organizations} onSaved={projectSaved} />}
          </div>
          {(() => {
            const next = projectAction(project, staff), here = canDoHere(project, staff);
            return <div className={`portal-next owner-${next.owner}`}>
              <WaitingBadge project={project} staff={staff} />
              <p className="portal-next-label">{next.label}</p>
              {here ? <NextStep project={project} staff={staff} actor={actor} busy={busy} act={act} onChanged={load} onDone={finished} />
                : staff && next.owner !== "none" && <a className="portal-link" href={`#${next.section}`}>{next.cta}</a>}
            </div>;
          })()}
          <ProjectSteps project={project} names />
            {project.request?.clientNotes && <div className="portal-client-notes"><h3>Notes from SBD</h3><p tabIndex={staff ? 0 : undefined} data-source={smartsheetHint("clientNotes")}>{project.request.clientNotes}</p></div>}
          <div className="portal-parts">{projectSections.map(([key, label]) => {
            const files = project.documents.filter((d) => !d.historical && !d.removed && (staff || !d.hidden)).length;
            const toApprove = project.filesSync?.waiting || 0, unsent = quoteFiles(project).ready.length;
            const count = (total: number, one: string) => `${total} ${one}${total === 1 ? "" : "s"}`;
            const known = (value: string) => value === "Awaiting Confirmation" ? "" : value;
            const asks = projectAction(project, staff).owner === (staff ? "sbd" : "client");
            const orderParts = [["payment", known(paymentLabel(project))], ["order", known(orderLabel(project))], ["projectInstall", orderLabel(project) !== "Installed" && projectInstall(project) && `Estimated install ${displayDate(projectInstall(project))}`]].filter(([, text]) => text) as [string, string][];
            const status: Record<ProjectSection, ReactNode> = {
              quotes: (staff && unsent && !quotesStatus(project, staff) ? `${count(unsent, "file")} ready to send` : quotesStatus(project, staff)) || "None sent yet",
              documents: staff && toApprove ? `${count(toApprove, "file")} to approve` : files ? count(files, "file") : "None yet",
              orders: orderParts.length ? orderParts.map(([field, text], index) => <Fragment key={field}>{index > 0 && " · "}<span data-source={smartsheetHint(field)}>{text}</span></Fragment>) : "Not started yet",
              photos: project.spaces?.length ? count(project.spaces.length, "space") : "None yet",
              contacts: project.request?.assignedTo ? <span data-source={smartsheetHint("request.assignedTo")}>SBD project manager: {project.request.assignedTo}</span> : "",
              overview: <span data-source={smartsheetHint("operator")}>{name(project.operatorId)}</span>,
            };
            const attention = (key === "quotes" && (staff ? needsRevision(project) : needsDecision(project))) || (key === "documents" && staff && toApprove > 0);
            // A link opens its own part. Otherwise staff start on the next job's part, and clients on their files.
            const starting = staff ? (asks && !canDoHere(project, staff) ? sectionFromHash(projectAction(project, staff).section).section : "") : files ? "documents" : "";
            const open = openSections ? openSections.includes(key) : key === starting;
            const toggle = () => { setDetailTarget(""); setOpenSections(open ? (openSections || [starting]).filter((other): other is ProjectSection => Boolean(other) && other !== key) : [...(openSections || (starting ? [starting as ProjectSection] : [])), key]); };
            return <Section key={key} id={key} title={label} status={status[key]} attention={attention} open={open} onToggle={toggle}>
              {key === "quotes" && <ProjectRequestsQuotes project={project} staff={staff} actor={actor} busy={busy} workflow={workflow} events={events} onChanged={load} />}
              {key === "documents" && <>
            {staff && <SharedFiles key={project._id} project={project} onChanged={load} />}
            <ProjectFiles project={project} presentation admin={actor?.role === "admin"} staff={staff} onChanged={load} tools={false} />
            <ProjectFiles project={project} presentation={false} admin={actor?.role === "admin"} staff={staff} onChanged={load} tools={false} />
            {actor?.role === "admin" && <section className="portal-panel"><FileIngest key={project._id} project={project} onChanged={load} /></section>}
              </>}
              {key === "photos" && <PhotoSpaces key={project._id} project={project} staff={staff} onChanged={load} />}
              {key === "orders" && <ProjectMilestones key={project._id} project={project} staff={staff} onChanged={load} />}
              {key === "orders" && (["orders", "payment"] as const).map(section => <ProjectOperations key={`${project._id}-${section}`} project={project} section={section} staff={staff} canManage={!!(staff || canManage(project.companyId) || canManage(project.operatorId))} busy={busy} workflow={workflow} onChanged={load} />)}
              {key === "contacts" && <>
          <section className="portal-panel" id="contacts"><h2>People</h2>{canAccessAccountTeam && <ProjectPeople key={project._id} {...directory} project={project} />}
              <dl className="portal-request-summary">
                {project.request?.contactName && <div tabIndex={staff ? 0 : undefined} data-source={smartsheetHint("contactName")}><dt>Primary contact</dt><dd>{project.request.contactName}</dd></div>}
                {project.request?.contactEmail && <div data-source={smartsheetHint("contactEmail")}><dt>Contact email</dt><dd><a href={`mailto:${project.request.contactEmail}`}>{project.request.contactEmail}</a></dd></div>}
                <div><dt>Who can approve quotes</dt><dd>{project.operatorApproval ? "Organization and operator administrators" : "Organization administrators"}</dd></div>
              </dl>
              {staff && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    const note = await ask({
                      title: project.operatorApproval ? "Remove operator approval?" : "Let the operator approve quotes?",
                      detail: project.operatorApproval
                        ? "Only organization administrators will be able to approve quotes on this project."
                        : "Operator administrators will be able to approve quotes on this project, as well as organization administrators.",
                      confirm: project.operatorApproval ? "Remove approval" : "Grant approval",
                      reply: { label: "Reason, kept in the project history" },
                    });
                    if (note)
                      workflow("operator-authority", {
                        value: !project.operatorApproval,
                        note,
                      });
                  }}
                >
                  {project.operatorApproval ? "Remove" : "Grant"} operator quote
                  approval
                </button>
              )}
          </section>
          <section className="portal-panel" id="activity">
            <h2>History</h2>
            {!events.length && <p className="portal-empty-copy">Updates to this project will appear here.</p>}
            {events.map((e) => (
              <div className="portal-row" key={e._id}>
                <div>
                  <strong>{activityLabel(e.action)}</strong>
                  <p>{e.note}</p>
                  <small>
                    {e.email} · {new Date(e.at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}
                    {e.resolution ? ` · ${resolutionLabel(e.resolution)}` : ""}
                  </small>
                </div>
                {staff &&
                  !e.resolution &&
                  [
                    "report-payment",
                    "report-delivery",
                    "delivery-issue",
                    "request-install",
                    "request-changes",
                  ].includes(e.action) && (
                    <ReportReply busy={busy} send={(resolution, note) => workflow("resolve-report", { requestId: e._id, resolution, note })} />
                  )}
              </div>
            ))}
          </section>
              </>}
              {key === "overview" && <div className="portal-panel portal-project-context">
            <dl className="portal-project-facts">
              {project.address && <div tabIndex={0} data-source={smartsheetHint("address")}><dt>Address</dt><dd>{project.address}</dd></div>}
              <div tabIndex={0} data-source={smartsheetHint("company")}><dt>Organization</dt><dd>{name(project.companyId)}</dd></div>
              {stateOf(project) && <div tabIndex={0} data-source={smartsheetHint("state")}><dt>State</dt><dd>{STATES[stateOf(project)]}</dd></div>}
              <div tabIndex={0} data-source={smartsheetHint("operator")}><dt>Operator</dt><dd>{name(project.operatorId)}</dd></div>
              {project.request?.assignedTo && <div tabIndex={0} data-source={smartsheetHint("request.assignedTo")}><dt>SBD project manager</dt><dd>{project.request.assignedTo}</dd></div>}
            </dl>
            {staff && staffNotes.length > 0 && <div className="portal-internal-notes"><h3>SBD notes <small>Staff only</small></h3>{staffNotes.map(note => <p key={note} tabIndex={0} data-source={smartsheetHint(note === project.request?.internalNotes ? "request.internalNotes" : "notes")}>{note}</p>)}</div>}
            {staff && project.smartsheetDetails && <details className="portal-sheet-details"><summary>All Smartsheet details ({Object.keys(project.smartsheetDetails).length})</summary><dl>{Object.entries(project.smartsheetDetails).map(([title, value]) => <div key={title} tabIndex={0} data-source={columnHint(title)}><dt>{title}</dt><dd>{value}</dd></div>)}</dl></details>}
              </div>}
            </Section>;
          })}</div>
        </div>
      )}
      {importing && staff && (
        <section className="portal-panel">
          <p>
            Choose the project export file and review the changes before importing.
            Existing approvals and earlier versions are kept.
          </p>
          <label>
            Export file
            <input
              type="file"
              accept=".json,application/json"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                setPreview(null);
                if (!file) return;
                if (file.size > 1_500_000) {
                  setMessage("Choose a file smaller than 1.5 MB");
                  return;
                }
                setSource(await file.text());
              }}
            />
          </label>
          <details>
            <summary>Review and correct details</summary>
            <p>
              Changes here update this upload only. They do not modify the
              original file.
            </p>
            {importRows.map((r, i) => (
              <div className="portal-panel" key={i}>
                <label>
                  Project name
                  <input
                    value={r.name}
                    onChange={(e) => correctImport(r, "name", e.target.value)}
                  />
                </label>
                <label>
                  Organization name
                  <input
                    value={r.company}
                    onChange={(e) =>
                      correctImport(r, "company", e.target.value)
                    }
                  />
                </label>
                <label>
                  Organization ID
                  <input
                    value={r.companyId}
                    onChange={(e) =>
                      correctImport(r, "companyId", e.target.value)
                    }
                  />
                </label>
                <label>
                  Operator name
                  <input
                    value={r.operator}
                    onChange={(e) =>
                      correctImport(r, "operator", e.target.value)
                    }
                  />
                </label>
                <label>
                  Payment
                  <select
                    value={r.payment}
                    onChange={(e) =>
                      correctImport(r, "payment", e.target.value)
                    }
                  >
                    <option value={r.payment}>{r.payment}</option>
                    {["Awaiting Confirmation", "Awaiting Payment", "Paid"]
                      .filter((v) => v !== r.payment)
                      .map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                  </select>
                </label>
              </div>
            ))}
          </details>
          <details>
            <summary>Edit the file contents</summary>
            <textarea
              aria-label="File contents"
              rows={12}
              value={source}
              onChange={(e) => {
                setSource(e.target.value);
                setPreview(null);
              }}
            />
          </details>
          <button
            disabled={busy || !source}
            onClick={() =>
              run(async () => {
                const value = await api("imports", {
                  action: "preview",
                  data: JSON.parse(source),
                });
                setPreview(value);
              })
            }
          >
            Preview import
          </button>
          {preview && (
            <>
              <h2>Review changes</h2>
              {preview.warnings.map((w, i) => (
                <p className="portal-alert" key={i}>
                  {w}
                </p>
              ))}
              <p>
                {preview.documents} documents · New organizations:{" "}
                {preview.newOrganizations.join(", ") || "None"}
              </p>
              <div className="portal-scroll">
                <table className="portal-table">
                  <thead>
                    <tr>
                      <th>Project</th>
                      <th>Organization</th>
                      <th>Operator</th>
                      <th>Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.changes.map((c, i) => (
                      <tr key={i}>
                        <td>{c.name}</td>
                        <td>{c.company}</td>
                        <td>{c.operator}</td>
                        <td>{c.action}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Importing makes these projects available to their assigned
                organizations.
              </p>
              <button
                disabled={busy}
                onClick={() =>
                  run(async () => {
                    await api("imports", {
                      action: "commit",
                      id: preview.id,
                    });
                    setPreview(null);
                    setMessage("Import finished.");
                  })
                }
              >
                Confirm and import
              </button>
            </>
          )}
        </section>
      )}
      {importing && staff && (
        <section className="portal-panel">
          <h2>Import history</h2>
          {history.map((h) => (
            <div className="portal-row" key={h._id}>
              <div>
                {new Date(h.createdAt).toLocaleString()}
                <p>{h.changes.map((c) => c.name).join(", ")}</p>
              </div>
              {h.rolledBack ? (
                <span>Undone</span>
              ) : (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={async () => {
                    if (
                      await ask({
                        title: "Undo this import?",
                        detail: "Project data goes back to how it was before this import, and projects it added are archived. This is not possible if any project has changed since.",
                        confirm: "Undo import",
                      })
                    )
                      run(() =>
                        api("imports", { action: "rollback", id: h._id }),
                      );
                  }}
                >
                  Undo import
                </button>
              )}
            </div>
          ))}
        </section>
      )}
      {tab === "create" && staff && createKind === "company" && createMethod === "scratch" && (
          <section className="portal-panel">
            <h2>New organization or operator</h2>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                run(async () => {
                  await api("organizations", {
                    action: "create", type: f.get("type"), name: f.get("name"),
                  });
                  router.push("/portal/organizations");
                });
              }}
            >
              <label>
                Type
                <select name="type" defaultValue={searchParams.get("type") === "operator" ? "operator" : "company"}>
                  <option value="company">Organization</option>
                  <option value="operator">Operator</option>
                </select>
              </label>
              <label>
                Name
                <input name="name" required />
              </label>
              <button disabled={busy}>Create</button>
            </form>
          </section>
      )}
      {tab === "account" && <AccountSettings onSaved={() => { load().catch((e) => setMessage(e.message)); }} />}
      {!loading && tab === "organizations" && canAccessAccountTeam && <OrganizationDirectory name={name} {...directory} />}
    </PortalShell>
  );
}
