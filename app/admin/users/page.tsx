"use client";
import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import "@/components/portal/portal.css";
import "./staff-access.css";
import { teams, type TeamId, type Assignment, type Preset } from "@/lib/staff-teams";

const OWNER = "ryanschumacher@themediashop.co";
const PROTECTED = [OWNER, "glenn@sbdid.com"];
type StaffUser = { position?: string; assignment?: Assignment; _id: string; email: string; fullName?: string; role: string; disabled?: boolean; portalAccess?: boolean };
type View = "all" | "admin" | "team" | "disabled";
const matchesView = (u: StaffUser, view: View) =>
  view === "all" || (view === "disabled" ? !!u.disabled : !u.disabled && (u.role === "admin") === (view === "admin"));

/** The less common actions for one person, kept out of the row until asked for. */
function RowMenu({ label, children }: { label: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => { if (ref.current) ref.current.open = false; };
    const outside = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) close(); };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      ref.current?.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);
  return (
    <details ref={ref} className="staff-menu" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary aria-label={label}>Manage</summary>
      <div className="staff-menu-list" onClick={() => { if (ref.current) ref.current.open = false; }}>{children}</div>
    </details>
  );
}

function TeamEditor({ user, roster, busy, save, close }: {
  user: StaffUser; roster: Preset[]; busy: boolean;
  save: (assignment: Assignment | null) => Promise<string>;
  close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState("");
  const match = roster.find(p => p.name.includes(" ") && p.name.toLowerCase() === user.fullName?.trim().toLowerCase());
  const initial = user.assignment || match;
  const [team, setTeam] = useState<TeamId | "">(initial?.team || "");
  const [title, setTitle] = useState(initial?.title ?? user.position ?? "");
  const [lead, setLead] = useState(initial?.lead || "");
  useEffect(() => { dialog.current?.showModal(); }, []);
  async function submit(assignment: Assignment | null) {
    const problem = await save(assignment);
    if (problem) setError(problem);
    else close();
  }
  return (
    <dialog ref={dialog} className="staff-editor" aria-labelledby="assignment-heading" onCancel={e => busy ? e.preventDefault() : close()}>
      <form onSubmit={e => { e.preventDefault(); if (team) submit({ team, title, lead }); }}>
        <h2 id="assignment-heading">{user.fullName || user.email}</h2>
        <p>Team assignments do not change account access or email signatures.</p>
        <label>Fill from the December 2026 org chart
          <select defaultValue={user.assignment ? "" : match?.name || ""} onChange={e => {
            const preset = roster.find(p => p.name === e.target.value);
            setTeam(preset?.team || ""); setTitle(preset?.title || ""); setLead(preset?.lead || "");
          }}>
            <option value="">Enter manually</option>
            {roster.map(p => <option key={p.name} value={p.name}>{p.name === "John" ? "John (surname unconfirmed)" : p.name}</option>)}
          </select>
        </label>
        <label>Team
          <select required value={team} onChange={e => { setTeam(e.target.value as TeamId | ""); setLead(""); }}>
            <option value="">Choose a team</option>
            {Object.entries(teams).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
        <label>Job title<input maxLength={120} value={title} onChange={e => setTitle(e.target.value)} /></label>
        <label>Reports to<input list="staff-leads" maxLength={80} value={lead} onChange={e => setLead(e.target.value)} /></label>
        <datalist id="staff-leads">{roster.filter(p => p.team === team && !p.lead && p.name !== user.fullName).map(p => <option key={p.name} value={p.name} />)}</datalist>
        {error && <p role="alert">{error}</p>}
        <div className="staff-buttons">
          <button disabled={busy}>Save team</button>
          <button className="secondary" type="button" disabled={busy} onClick={close}>Cancel</button>
          {user.assignment && <button className="secondary" type="button" disabled={busy} onClick={() => submit(null)}>Unassign</button>}
        </div>
      </form>
    </dialog>
  );
}

export default function StaffAccess() {
  const [roster, setRoster] = useState<Preset[]>([]);
  const [editing, setEditing] = useState<StaffUser | null>(null);
  const [teamFilter, setTeamFilter] = useState("");
  const { data: session } = useSession();
  const [query, setQuery] = useState(""), [view, setView] = useState<View>("all");
  const [users, setUsers] = useState<StaffUser[] | null>(null),
    [invites, setInvites] = useState<
      {
        email: string;
        delivery: string;
        expiresAt: string;
      }[]
    >([]),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function load() {
    const r = await fetch("/api/admin/users");
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    setUsers(d.users);
    setRoster(d.roster || []);
    setInvites(d.invitations);
  }
  useEffect(() => {
    load().catch((e) => setMessage(e.message));
  }, []);
  async function send(data: unknown, method = "POST", url = "/api/admin/users", done = "Saved successfully.") {
    setBusy(true);
    try {
      const r = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(method === "DELETE" ? {} : { body: JSON.stringify(data) }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      await load();
      setMessage(d.message || done);
      return "";
    } catch (e) {
      const problem = e instanceof Error ? e.message : "Please try again";
      setMessage(problem);
      return problem;
    } finally {
      setBusy(false);
    }
  }
  const staff = [...(users || [])].sort((a, b) =>
    Number(!!a.disabled) - Number(!!b.disabled) || (a.fullName || a.email).localeCompare(b.fullName || b.email));
  const words = query.trim().toLowerCase();
  const shown = staff.filter((u) => matchesView(u, view) &&
    (!teamFilter || (u.assignment?.team || "none") === teamFilter) &&
    `${u.fullName || ""} ${u.email} ${u.assignment?.title || ""} ${u.assignment?.lead || ""}`.toLowerCase().includes(words));
  const views: [View, string][] = [["all", "All"], ["admin", "Administrators"], ["team", "Team"], ["disabled", "Disabled"]];
  return (
    <div className="portal-app staff-access">
      <h1>Staff access</h1>
      {editing && <TeamEditor user={editing} roster={roster} busy={busy} close={() => setEditing(null)}
        save={assignment => send({ id: editing._id, assignment }, "PUT", undefined, "Team assignment saved.")} />}
      <p>
        Team members manage website content. Administrators can also manage staff access.
        Company and operator accounts are managed in Client Portal.
      </p>
      {message && (
        <div className="staff-message">
          <p role="status">{message}</p>
          <button type="button" className="secondary" aria-label="Dismiss message" onClick={() => setMessage("")}>×</button>
        </div>
      )}
      <form
        className="portal-panel staff-invite"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          send({ email: f.get("email") });
        }}
      >
        <label htmlFor="staff-invite-email">Invite a team member</label>
        <input id="staff-invite-email" type="email" name="email" placeholder="name@seniorbydesign.com" autoComplete="off" required />
        <button disabled={busy}>Send invitation</button>
      </form>
      {invites.length > 0 && (
        <section className="portal-panel staff-panel">
          <h2>Open invitations <span className="portal-count">{invites.length}</span></h2>
          <ul className="staff-list">
            {invites.map((i, n) => {
              const expired = new Date(i.expiresAt) < new Date();
              return (
                <li className="staff-line staff-invitation" key={n}>
                  <span className="staff-name">{i.email}</span>
                  <span className={`admin-chip ${expired || i.delivery === "failed" ? "off" : "waiting"}`}>
                    {expired ? "Expired" : i.delivery === "sent" ? "Sent" : i.delivery === "failed" ? "Email failed" : "Sending"}
                  </span>
                  <span className="staff-buttons">
                    <button className="secondary" disabled={busy} aria-label={`Resend invitation to ${i.email}`} onClick={() => send({ email: i.email })}>Resend</button>
                    <button className="secondary" disabled={busy} aria-label={`Revoke invitation for ${i.email}`} onClick={() => send({ email: i.email, action: "revoke" })}>Revoke</button>
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="portal-panel staff-panel">
        <div className="staff-tools">
          <h2>Staff {users && <span className="portal-count">{users.length}</span>}</h2>
          <input type="search" aria-label="Search by name, email, job title or lead" placeholder="Search staff or job title" value={query} onChange={(e) => setQuery(e.target.value)} />
          <select aria-label="Filter by team" value={teamFilter} onChange={e => setTeamFilter(e.target.value)}>
            <option value="">All teams</option>
            {Object.entries(teams).map(([key, label]) => <option key={key} value={key}>{label} ({staff.filter(u => u.assignment?.team === key).length})</option>)}
            <option value="none">Unassigned ({staff.filter(u => !u.assignment).length})</option>
          </select>
          <select aria-label="Show" value={view} onChange={(e) => setView(e.target.value as View)}>
            {views.map(([key, label]) => <option key={key} value={key}>{label} ({staff.filter((u) => matchesView(u, key)).length})</option>)}
          </select>
        </div>
        <div className="staff-line staff-head" aria-hidden="true">
          <span>Name</span><span>Access</span><span>Client portal</span><span>Status</span><span />
        </div>
        <ul className="staff-list">
          {shown.map((u) => {
            const name = u.fullName || u.email;
            const own = u._id === session?.user?.id;
            const editable = !PROTECTED.includes(u.email.toLowerCase()) && !own;
            return (
              <li className={`staff-line${u.disabled ? " is-disabled" : ""}`} key={u._id}>
                <span className="staff-name">
                  <strong>{name}{own && " (you)"}</strong>
                  {u.fullName && <small>{u.email}</small>}
                  <button type="button" className="staff-assignment" disabled={busy} aria-label={`Edit team for ${name}`} onClick={() => setEditing(u)}>
                    {u.assignment ? teams[u.assignment.team] : "Assign team"}
                  </button>
                  {u.assignment?.title && <small>{u.assignment.title}</small>}
                  {u.assignment?.lead && <small>Reports to {u.assignment.lead}</small>}
                </span>
                <span className="staff-role">
                  {editable ? (
                    <select
                      aria-label={`Role for ${name}`}
                      value={u.role}
                      disabled={busy}
                      onChange={(e) => {
                        const role = e.target.value;
                        if (confirm(`Change ${name} to ${role === "admin" ? "Administrator (can manage staff access)" : "Team"}? They will need to sign in again.`))
                          send({ id: u._id, role }, "PUT", undefined, `${name} is now ${role === "admin" ? "an administrator" : "a team member"}.`);
                      }}
                    >
                      <option value="team">Team</option>
                      <option value="admin">Administrator</option>
                    </select>
                  ) : (u.role === "admin" ? "Administrator" : "Team")}
                </span>
                <label className="staff-portal">
                  <input
                    type="checkbox"
                    aria-label={`Client portal access for ${name}`}
                    disabled={busy}
                    checked={u.portalAccess === true}
                    onChange={(e) => send({ id: u._id, portalAccess: e.target.checked }, "PUT", undefined, `Client portal access turned ${e.target.checked ? "on" : "off"} for ${name}.`)}
                  />
                  <span aria-hidden="true">Portal</span>
                </label>
                <span className="staff-status"><span className={`admin-chip ${u.disabled ? "off" : "good"}`}>{u.disabled ? "Disabled" : "Active"}</span></span>
                <RowMenu label={`Manage ${name}`}>
                  {!u.disabled && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (confirm(`Email ${u.email} a link to choose a new password? Their current password keeps working until they use the link, which lasts 24 hours.`))
                          send({ id: u._id, action: "reset" });
                      }}
                    >
                      Send password reset
                    </button>
                  )}
                  {editable && (
                    <>
                      <button type="button" disabled={busy} onClick={() => send({ id: u._id, disabled: !u.disabled }, "PUT", undefined, `${name} was ${u.disabled ? "restored" : "disabled"}.`)}>
                        {u.disabled ? "Restore account" : "Disable account"}
                      </button>
                      <button
                        type="button"
                        className="staff-delete"
                        disabled={busy}
                        onClick={() => {
                          if (confirm(`Delete ${name}'s staff account? They're signed out right away and can't sign in again. Their history stays, and you can invite this email again later. This can't be undone.`))
                            send(null, "DELETE", `/api/admin/users/${u._id}`, `${u.email} was deleted.`);
                        }}
                      >
                        Delete account
                      </button>
                    </>
                  )}
                </RowMenu>
              </li>
            );
          })}
        </ul>
        {!users && !message && <p className="staff-empty">Loading staff…</p>}
        {users && shown.length === 0 && (
          <p className="staff-empty">No staff match. <button type="button" className="secondary" onClick={() => { setQuery(""); setView("all"); setTeamFilter(""); }}>Show everyone</button></p>
        )}
      </section>
    </div>
  );
}
