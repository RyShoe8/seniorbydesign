"use client";
import { placeOf, searchName, titleOf } from "@/lib/portal/names";
import type { DisplaySpace } from "@/lib/portal/spaces";
import type { ShownInvoice } from "@/lib/quickbooks/sync";
import { smartsheetHint, type SheetSource } from "@/lib/smartsheet/field-hints";
import Link from "next/link";
import { QuickFind } from "./ProjectWork";
import { AskHost } from "./Ask";
import Image from "next/image";
import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import type { Project, Organization, SheetQuoteRow } from "@/lib/portal/types";

export type DisplayProject = Omit<Project, "documents" | "spaces" | "smartsheet" | "sheetQuoteRows" | "quickbooks"> & {
  /** QuickBooks invoices matched to this project. Staff only. */
  invoices?: ShownInvoice[];
  /** The name people read, and the state taken out of it. `name` stays as the sheet has it. */
  title?: string;
  state?: string;
  documents: (Omit<Project["documents"][number], "url"> & { sourceLocation?: string })[];
  spaces?: DisplaySpace[];
  smartsheetDetails?: Record<string, string>;
  /** What clients have told SBD that nobody has answered yet. Staff only. */
  openReports?: string[];
  /** Which Smartsheet cell each value came from. Staff only. */
  sheetSource?: SheetSource;
  /** Clients receive these without `rowId` and `details`. */
  sheetQuoteRows?: (Pick<SheetQuoteRow, "quote" | "name" | "install" | "projectPhase" | "status"> & { title?: string } & Partial<Pick<SheetQuoteRow, "rowId" | "rowNumber" | "rowUrl" | "details">>)[];
};
export function PortalIcon({
  name,
  size = 20,
}: {
  name: string;
  size?: number;
}) {
  const paths: Record<string, ReactNode> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
      </>
    ),
    projects: (
      <>
        <path d="M3 21V7l9-4 9 4v14M8 21v-5h8v5M7 9h2m6 0h2M7 12h2m6 0h2M1 21h22" />
      </>
    ),
    approvals: (
      <>
        <rect x="5" y="3" width="14" height="18" rx="2" />
        <path d="m8 12 3 3 5-6M9 3V1m6 2V1" />
      </>
    ),
    orders: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="2" />
        <path d="M3 10h18M8 2v6m8-6v6m-9 7h3m4 0h3" />
      </>
    ),
    documents: (
      <>
        <path d="M14 2H5v20h14V7zM14 2v5h5M8 12h8m-8 4h8" />
      </>
    ),
    members: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M2 21v-3a7 7 0 0 1 14 0v3M16 5a3 3 0 0 1 0 6m2 3a6 6 0 0 1 4 6" />
      </>
    ),
    organizations: (
      <>
        <rect x="3" y="5" width="18" height="16" rx="1" />
        <path d="M8 5V2h8v3M7 10h2m6 0h2M7 14h2m6 0h2m-6 7v-4h2v4" />
      </>
    ),
    imports: (
      <>
        <path d="M12 16V3m-5 5 5-5 5 5M3 15v6h18v-6" />
      </>
    ),
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    search: (
      <>
        <circle cx="10" cy="10" r="6" />
        <path d="m15 15 6 6" />
      </>
    ),
    check: <path d="m5 12 4 4L20 5" />,
    pin: (
      <>
        <path d="M19 9c0 6-7 12-7 12S5 15 5 9a7 7 0 1 1 14 0Z" />
        <circle cx="12" cy="9" r="2" />
      </>
    ),
    logout: (
      <>
        <path d="M9 3H3v18h6m4-9h9m-4-4 4 4-4 4" />
      </>
    ),
    menu: <path d="M3 6h18M3 12h18M3 18h18" />,
    home: <path d="m3 11 9-8 9 8M5 9.5V21h14V9.5M10 21v-6h4v6" />,
    portfolio: (<><rect x="3" y="3" width="18" height="18" rx="1" /><path d="m3 17 5-5 4 4 3-3 6 6M15 8h.01" /></>),
    services: <path d="m12 3 9 9-9 9-9-9zM8 12h8" />,
    team: (<><circle cx="12" cy="8" r="4" /><path d="M4 21v-1a8 8 0 0 1 16 0v1" /></>),
    journal: <path d="M5 3h14v18H5zM9 8h6M9 12h6M9 16h4" />,
    link: <path d="M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1m2 4a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" />,
    brochure: <path d="M12 6c-2-2-5-3-9-3v16c4 0 7 1 9 3 2-2 5-3 9-3V3c-4 0-7 1-9 3Zm0 0v16" />,
    mail: (<><rect x="3" y="5" width="18" height="14" rx="1" /><path d="m3 7 9 7 9-7" /></>),
    media: <path d="M3 6h6l2 3h10v11H3z" />,
    pen: <path d="M4 20l1-5L16 4l4 4L9 19zM14 6l4 4" />,
    gear: (<><circle cx="12" cy="12" r="3" /><path d="M12 2v4m0 12v4M2 12h4m12 0h4M5 5l3 3m8 8 3 3M5 19l3-3m8-8 3-3" /></>),
    sync: <path d="M4 10a8 8 0 0 1 14-4l2 2m0-5v5h-5M20 14a8 8 0 0 1-14 4l-2-2m0 5v-5h5" />,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name] || paths.projects}
    </svg>
  );
}
export function displayDate(value: string | null) {
  return value
    ? new Date(`${value}T12:00:00`).toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "To be scheduled";
}
export function StatusBadge({ value }: { value: string }) {
  const tone = ["Approved", "Budget approved", "Paid", "Delivered"].includes(value)
    ? "complete"
    : value === "Ordered"
      ? "progress"
      : "pending";
  return (
    <span className={`portal-status ${tone}`}>
      <i />
      {value}
    </span>
  );
}
export function PortalShell({
  children,
  tab,
  title,
  email,
  organization,
  navigation,
  navigate,
  signOut,
  staff,
  projects = [],
  name = (id: string) => id,
  badges = {},
}: {
  /** For the find box. */
  projects?: DisplayProject[];
  name?: (id: string) => string;
  /** Counts of waiting work, by navigation key. */
  badges?: Record<string, number>;
  children: ReactNode;
  tab: string;
  title: string;
  email: string;
  organization: string;
  navigation: string[][];
  navigate: (tab: string) => void;
  signOut: () => void;
  staff: boolean;
}) {
  const [menu, setMenu] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === "Escape") { setMenu(false); menuButton.current?.focus(); }
    };
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [menu]);
  useEffect(() => { setMenu(false); }, [tab, title]);
  return (
    <div className="portal-app portal-workspace">
      <a className="workspace-skip" href="#portal-content">Skip to content</a>
      {menu && <button className="portal-menu-backdrop" aria-label="Close navigation" onClick={() => setMenu(false)} />}
      <aside id="portal-navigation" className={`portal-sidebar ${menu ? "is-open" : ""}`}>
        <button
          className="portal-brand"
          onClick={() => { setMenu(false); navigate("overview"); }}
          aria-label="Senior By Design overview"
        >
          <Image
            src="/images/sbd-logo-transparent.png"
            alt="Senior By Design"
            width={150}
            height={52}
          />
          <span>SOUL WARMING INTERIORS</span>
        </button>
        <div className="portal-workspace-label">{staff ? "PROJECT WORKSPACE" : "YOUR PROJECTS"}</div>
        <nav aria-label="Portal navigation">
          {navigation.map(([key, label, group], index) => (<Fragment key={key}>
            {group && group !== navigation[index - 1]?.[2] && <span className="portal-nav-group">{group}</span>}
            <Link
              href={`/portal/${key}`}
              className={`portal-nav-item ${tab === key ? "active" : ""}`}
              aria-current={tab === key ? "page" : undefined}
              onClick={() => {
                setMenu(false);
              }}
            >
              <PortalIcon name={key === "requests" ? "approvals" : key === "remodels" ? "projects" : key === "contacts" ? "members" : key === "smartsheet" ? "sync" : key === "quickbooks" ? "documents" : key} />
              <span>{label}</span>
              {badges[key] > 0 && <span className="portal-nav-badge"><span className="portal-sr-only">, waiting: </span>{badges[key]}</span>}
            </Link>
          </Fragment>))}
        </nav>
        <div className="portal-sidebar-bottom">
          <div className="portal-concierge">
            <span className="portal-eyebrow">THOUGHTFULLY CONNECTED</span>
            <span>Your partnership with SBD.</span>
          </div>
          {staff && (
            <Link href="/admin" className="portal-website-link">
              Website administration <PortalIcon name="arrow" size={15} />
            </Link>
          )}
          <Link href="/portal/account" className="portal-website-link portal-account-link" aria-current={tab === "account" ? "page" : undefined} onClick={() => setMenu(false)}>
            <PortalIcon name="team" size={17} />
            Account settings
          </Link>
          <button className="portal-signout" onClick={signOut}>
            <PortalIcon name="logout" size={17} />
            Sign out
          </button>
        </div>
      </aside>
      <div className="portal-main-shell">
        <header className="portal-topbar">
          <div className="portal-breadcrumb">
            <button
              ref={menuButton}
              className="portal-mobile-menu"
              aria-controls="portal-navigation"
              onClick={() => setMenu(!menu)}
              aria-label="Toggle navigation"
              aria-expanded={menu}
            >
              <PortalIcon name="menu" />
            </button>
            <span>{staff ? "Workspace" : "Client portal"}</span>
            <span className="portal-breadcrumb-divider">/</span>
            <strong>{title}</strong>
          </div>
          <Link className="portal-mobile-brand" href="/portal/overview" aria-label="Senior By Design overview" onClick={() => setMenu(false)}>
            <Image src="/images/sbd-logo-transparent.png" alt="Senior By Design" width={92} height={32} />
          </Link>
          <QuickFind projects={projects} name={name} />
          <div className="portal-identity">
            <div>
              <strong>{organization}</strong>
              <span>{email}</span>
            </div>
            <details className="portal-account-menu">
              <summary className="portal-avatar" aria-label="Account menu">
                {(organization || email || "SBD")
                  .split(/[ @]/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((w) => w[0])
                  .join("")
                  .toUpperCase()}
              </summary>
              <div className="portal-account-menu-list">
                <span>{email}</span>
                <Link href="/portal/account" onClick={(event) => event.currentTarget.closest("details")?.removeAttribute("open")}>Account settings</Link>
                <button type="button" onClick={signOut}>Sign out</button>
              </div>
            </details>
          </div>
        </header>
        <main id="portal-content" className="portal-content">
          {children}
          <AskHost />
          <footer className="portal-footer">
            <span>SENIOR BY DESIGN</span>
            <span>Thoughtful spaces. Lasting partnerships.</span>
          </footer>
        </main>
      </div>
    </div>
  );
}

const fileDate = (doc: DisplayProject["documents"][number]) => doc.sourceModified || doc.ingestedAt || "";
/** Every file the viewer can open: the newest first, then all of them by project. */
export function FileLibrary({ staff, projects, organizations, search, setSearch, org, setOrg }: {
  staff: boolean; projects: DisplayProject[]; organizations: Organization[];
  search: string; setSearch: (s: string) => void; org: string; setOrg: (s: string) => void;
}) {
  const scoped = projects.filter((p) => !p.archived && (!org || [p.companyId, p.operatorId].includes(org)));
  const libraries = scoped
    .map((p) => ({ project: p, docs: p.documents.filter((d) => !d.removed && `${d.name} ${d.category} ${searchName(p)}`.toLowerCase().includes(search.trim().toLowerCase())) }))
    .filter(({ docs }) => docs.length)
    .sort((a, b) => titleOf(a.project).localeCompare(titleOf(b.project)));
  const newest = libraries.flatMap(({ project, docs }) => docs.filter((d) => !d.historical).map((doc) => ({ project, doc })))
    .sort((a, b) => fileDate(b.doc).localeCompare(fileDate(a.doc)));
  const row = (p: DisplayProject, d: DisplayProject["documents"][number], withProject = false) => (
    <a
      className="portal-library-row"
      data-source={staff ? d.sourceLocation ? `SharePoint: ${d.sourceLocation}. This portal version is a saved copy from the last import; the source may have changed since then.` : "Portal: No SharePoint source path is recorded for this file." : undefined}
      key={`${p._id}-${d.id}`}
      href={`/api/portal/documents?project=${encodeURIComponent(p._id)}&document=${encodeURIComponent(d.id)}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      <span className="portal-row-main">
        <strong>{d.name}</strong>
        <span>{[withProject && titleOf(p), d.category, d.historical ? `Version ${d.revision || 1}` : fileDate(d) && displayDate(fileDate(d).slice(0, 10))].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="portal-queue-cta">Open<span className="portal-sr-only"> (opens in a new tab)</span></span>
    </a>
  );
  return (
    <>
      <div className="portal-work-heading"><h1>Files</h1></div>
      <div className="portal-list-tools">
        <label className="portal-list-search">Find a file<input type="search" placeholder="File or project name" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        {staff && organizations.length > 1 && <label>Organization or operator<select value={org} onChange={(e) => setOrg(e.target.value)}>
          <option value="">All</option>
          {([["company", "Organizations"], ["operator", "Operators"]] as const).map(([type, label]) => (
            <optgroup key={type} label={label}>
              {organizations.filter((o) => o.type === type).map((o) => <option key={o._id} value={o._id}>{o.name}</option>)}
            </optgroup>
          ))}
        </select></label>}
      </div>
      {!libraries.length && <p className="portal-empty-copy">{search ? "No files match your search." : "Files will appear here as they are added to your projects."}</p>}
      {newest.length > 0 && <section className="portal-newest" aria-labelledby="newest-files">
        <h2 id="newest-files">{search ? "Matching files" : "Newest files"}</h2>
        {newest.slice(0, search ? 20 : 6).map(({ project, doc }) => row(project, doc, true))}
        {search && newest.length > 20 && <p className="portal-muted">Showing the newest 20 of {newest.length}. Type more of the name to narrow it down.</p>}
      </section>}
      {!search && libraries.length > 0 && <section aria-labelledby="files-by-project">
        <h2 id="files-by-project">By project</h2>
        {libraries.map(({ project: p, docs }) => {
          const current = docs.filter((d) => !d.historical), earlier = docs.filter((d) => d.historical);
          return <details className="portal-library-project" data-source-project={p._id} key={p._id} open={libraries.length === 1}>
            <summary>
              <span className="portal-row-main">
                <strong data-source={smartsheetHint("name")}>{titleOf(p)}</strong>
                <span data-source={smartsheetHint("place")}>{placeOf(p)}</span>
              </span>
              <span className="portal-library-count">{current.length} {current.length === 1 ? "file" : "files"}</span>
            </summary>
            {current.map((d) => row(p, d))}
            {earlier.length > 0 && <details className="portal-revisions"><summary>Earlier versions ({earlier.length})</summary>{earlier.map((d) => row(p, d))}</details>}
          </details>;
        })}
      </section>}
    </>
  );
}
