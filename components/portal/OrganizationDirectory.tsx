"use client";
import { placeOf, searchName, stateOf, STATES, statesOf, titleOf } from "@/lib/portal/names";
import { projectPhase } from "@/lib/portal/requests";
import { ask } from "./Ask";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Organization, Membership } from "@/lib/portal/types";
import type { DisplayProject as Project } from "./PortalWorkspace";
import { inviteEmails, sendInviteBatch } from "@/lib/portal/invite-batch";

type Invitation = {
  email: string;
  organizationId: string;
  role: string;
  projectIds?: string[];
  delivery: string;
  expiresAt: string;
};
type Props = {
  organizations: Organization[];
  projects: Project[];
  members: Membership[];
  invitations: Invitation[];
  staff: boolean;
  actorId: string;
  send: (data: unknown) => Promise<{ history: Entry[] }>;
  reload: () => Promise<void>;
};
type Entry = {
  action: string;
  at: string;
  by?: string;
  email?: string;
  description?: string;
};
type Group = Props & { org: Organization; project?: Project };
type Target = { member?: Membership; invite?: Invitation; email?: string };
const belongs = (p: Project, id: string) =>
  !p.archived && (p.companyId === id || p.operatorId === id);
const matches = (q: string, ...values: unknown[]) =>
  values.join(" ").toLowerCase().includes(q.trim().toLowerCase());
function group(props: Props, org: Organization): Group {
  return {
    ...props,
    org,
    projects: props.projects.filter((p) => belongs(p, org._id)),
    members: props.members.filter((m) => m.organizationId === org._id),
    invitations: props.invitations.filter((i) => i.organizationId === org._id),
  };
}
function scopeText(ids?: string[]) {
  return ids
    ? ids.length + " selected project" + (ids.length === 1 ? "" : "s")
    : "All current and future projects";
}
function message(e: unknown) {
  return e instanceof Error ? e.message : "Could not save. Try again.";
}

export function AccessDrawer({
  org,
  projects,
  project,
  member,
  invite,
  email,
  close,
  send,
  reload,
}: Group & Target & { close: (notice?: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = dialog.current!;
    d.showModal();
    return () => d.close();
  }, []);
  const target = member || invite;
  const [emails, setEmails] = useState(target?.email || email || "");
  const [role, setRole] = useState(target?.role || "member");
  const [active, setActive] = useState(member?.active ?? true);
  const [all, setAll] = useState(!!target && !target.projectIds);
  const [ids, setIds] = useState(() =>
    projects
      .filter(
        (p) =>
          all || target?.projectIds?.includes(p._id) || project?._id === p._id,
      )
      .map((p) => p._id),
  );
  const [q, search] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const visible = projects.filter((p) => matches(q, searchName(p)));
  const wide = all || role === "admin";
  async function save() {
    setError("");
    setBusy(true);
    try {
      const data = {
        organizationId: org._id,
        role,
        scope: wide ? "all" : "selected",
        projectIds: wide ? undefined : ids,
      };
      if (member) {
        await send({
          ...data,
          action: "membership",
          memberId: member._id,
          active,
          previous: JSON.stringify([
            member.role,
            member.active,
            member.projectIds ?? null,
          ]),
        });
      } else {
        const results = await sendInviteBatch(
          inviteEmails(emails),
          async (email) => {
            await send({ ...data, action: "invite", email, replace: !!invite });
          },
        );
        const failed = results.filter((r) => !r.sent);
        if (failed.length) {
          setEmails(failed.map((r) => r.email).join(", "));
          setError(
            results.length -
              failed.length +
              " sent. " +
              failed.map((r) => r.email + " - " + r.error).join(" "),
          );
          await reload();
          return;
        }
      }
      await reload();
      close(
        member ? "Access updated for " + member.email : "Invitations sent.",
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      className="access-drawer"
      ref={dialog}
      aria-labelledby="access-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <header className="access-line">
          <div>
            <small>{org.name}</small>
            <h2 id="access-title">
              {member
                ? "Edit access"
                : invite
                  ? "Edit invitation"
                  : "Invite people"}
            </h2>
          </div>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={() => close()}
          >
            Cancel
          </button>
        </header>
        <fieldset disabled={busy}>
          {target ? (
            <strong>{target.email}</strong>
          ) : (
            <label>
              Email addresses
              <textarea
                required
                value={emails}
                onChange={(e) => setEmails(e.target.value)}
                placeholder="alex@example.com, sam@example.com"
              />
              <small>
                Up to 20 people, separated by commas or new lines. Everyone gets
                the same access.
              </small>
            </label>
          )}
          {member && (
            <label className="access-check">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              Active in this organization
            </label>
          )}
          <label>
            Role
            <select
              value={role}
              onChange={(e) => {
                setRole(e.target.value);
                setAll(false);
              }}
            >
              <option value="member">Member</option>
              <option value="admin">Account administrator</option>
            </select>
          </label>
          {role === "admin" ? (
            <p>
              Administrators can manage people, see all current and future
              projects and approve where authorized.
            </p>
          ) : (
            <>
              <strong>Which projects can they see?</strong>
              <label className="access-check">
                <input
                  type="radio"
                  name="scope"
                  checked={!all}
                  onChange={() => setAll(false)}
                />
                Selected projects only
              </label>
              <label className="access-check">
                <input
                  type="radio"
                  name="scope"
                  checked={all}
                  onChange={() => setAll(true)}
                />
                All current and future projects
              </label>
              {!all && (
                <>
                  <input
                    type="search"
                    aria-label="Search projects"
                    placeholder="Search by project or location"
                    value={q}
                    onChange={(e) => search(e.target.value)}
                  />
                  <div className="access-line">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() =>
                        setIds([
                          ...new Set([...ids, ...visible.map((p) => p._id)]),
                        ])
                      }
                    >
                      {q ? "Select results" : "Select all"}
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setIds([])}
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="access-options">
                    {visible.map((p) => (
                      <label className="access-check" key={p._id}>
                        <input
                          type="checkbox"
                          checked={ids.includes(p._id)}
                          onChange={(e) =>
                            setIds(
                              e.target.checked
                                ? [...ids, p._id]
                                : ids.filter((id) => id !== p._id),
                            )
                          }
                        />
                        <span>
                          {titleOf(p)}
                          <small>{placeOf(p)}</small>
                        </span>
                      </label>
                    ))}
                    {!visible.length && (
                      <p>
                        {projects.length
                          ? "No projects match."
                          : "No active projects assigned yet."}
                      </p>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </fieldset>
        <footer>
          <strong aria-live="polite">
            {!active
              ? "No access through " + org.name
              : scopeText(wide ? undefined : ids)}
          </strong>
          {active && !wide && !ids.length && (
            <small>
              {member
                ? "This removes all project access through this organization."
                : "Select at least one project."}
            </small>
          )}
          {error && <p role="alert">{error}</p>}
          <button disabled={busy || (!member && !wide && !ids.length)}>
            {busy
              ? "Saving..."
              : member
                ? "Save access"
                : invite
                  ? "Save and resend"
                  : "Send invitations"}
          </button>
        </footer>
      </form>
    </dialog>
  );
}

/** The projects someone was given, cut short when there are many. "Edit access" lists them all. */
function ProjectNames({ projects, ids }: { projects: Project[]; ids: string[] }) {
  const names = projects.filter((p) => ids.includes(p._id)).map(titleOf);
  return <small>{names.slice(0, 3).join(", ")}{names.length > 3 && ` and ${names.length - 3} more`}</small>;
}

function People(props: Group & { find?: string }) {
  const {
    org,
    project,
    members,
    invitations,
    projects,
    actorId,
    staff,
    send,
    reload,
  } = props;
  const [target, edit] = useState<Target | null>(null);
  const [q, search] = useState(props.find || "");
  const [notice, notify] = useState("");
  const eligible = (m: Membership | Invitation) =>
    !project || !m.projectIds || m.projectIds.includes(project._id);
  const unassignedInvites = invitations.filter((i) => !eligible(i));
  const others = members.filter((m) => m.active && !eligible(m));
  const people = members.filter(
    (m) =>
      (!project || m.active) &&
      eligible(m) &&
      matches(q, m.email, m.fullName, m.position, m.phone),
  );
  const pending = invitations.filter((i) => eligible(i) && matches(q, i.email));
  return (
    <section className="access-team">
      <div className="access-line">
        <h3>
          {project
            ? "People with access to " + titleOf(project) + " through " + org.name
            : "People & access"}
        </h3>
        <button onClick={() => edit({})}>Invite people</button>
      </div>
      {unassignedInvites.length > 0 && (
        <label>
          Add this project to a pending invitation
          <select
            value=""
            onChange={(e) =>
              edit({
                invite: unassignedInvites.find(
                  (i) => i.email === e.target.value,
                ),
              })
            }
          >
            <option value="" disabled>
              Choose an invitation
            </option>
            {unassignedInvites.map((i) => (
              <option key={i.email} value={i.email}>
                {i.email}
              </option>
            ))}
          </select>
        </label>
      )}
      {others.length > 0 && (
        <label>
          Add an existing member
          <select
            value=""
            onChange={(e) =>
              edit({ member: others.find((m) => m._id === e.target.value) })
            }
          >
            <option value="" disabled>
              Choose a person
            </option>
            {others.map((m) => (
              <option key={m._id} value={m._id}>
                {m.email}
              </option>
            ))}
          </select>
        </label>
      )}
      <input
        type="search"
        placeholder="Search people or invitations"
        aria-label="Search people or invitations"
        value={q}
        onChange={(e) => search(e.target.value)}
      />
      {notice && <p role="status">{notice}</p>}
      {!people.length && !pending.length && (
        <p>{q ? "No matching people." : "No people or invitations yet."}</p>
      )}
      <Shortened items={people} limit={25} noun="people">
        {(m) => <div className="access-line access-row" key={m._id}>
          <div>
            <strong>{m.fullName || m.email}</strong>
            <small>{[m.fullName && m.email, m.position, m.phone].filter(Boolean).join(" / ")}</small>
            <small>
              {m.active ? "Active" : "Disabled"} /{" "}
              {m.role === "admin" ? "Administrator" : "Member"} /{" "}
              {scopeText(m.projectIds)}
            </small>
            {m.projectIds && <ProjectNames projects={projects} ids={m.projectIds} />}
          </div>
          {staff || actorId !== m.userId ? (
            <button className="secondary" onClick={() => edit({ member: m })}>
              Edit access
            </button>
          ) : (
            <span>You</span>
          )}
        </div>}
      </Shortened>
      {pending.length > 0 && <h3>Pending invitations</h3>}
      {pending.map((i) => (
        <div key={i.email} className="access-row access-line">
          <div>
            <strong>{i.email}</strong>
            <small>
              {new Date(i.expiresAt) < new Date() ? "Expired" : i.delivery} /{" "}
              {i.role === "admin" ? "Administrator" : "Member"} /{" "}
              {scopeText(i.projectIds)}
            </small>
            {i.projectIds && <ProjectNames projects={projects} ids={i.projectIds} />}
          </div>
          <div className="access-line">
            <button className="secondary" onClick={() => edit({ invite: i })}>
              Edit and resend
            </button>
            <button
              className="secondary"
              onClick={async () => {
                if (!(await ask({ title: "Revoke this invitation?", detail: `${i.email} will no longer be able to use it.`, confirm: "Revoke invitation" })))
                  return;
                try {
                  await send({
                    action: "revoke-invite",
                    email: i.email,
                    organizationId: org._id,
                  });
                  await reload();
                  notify("Invitation revoked.");
                } catch (e) {
                  notify(message(e));
                }
              }}
            >
              Revoke
            </button>
          </div>
        </div>
      ))}
      {target && (
        <AccessDrawer
          {...props}
          {...target}
          close={(msg) => {
            edit(null);
            notify(msg || "");
          }}
        />
      )}
    </section>
  );
}
export function ProjectPeople(props: Props & { project: Project }) {
  return (
    <div className="org-access">
      {props.organizations
        .filter((o) => o.active && belongs(props.project, o._id))
        .map((o) => (
          <People key={o._id} {...group(props, o)} project={props.project} />
        ))}
    </div>
  );
}

const VIEWS = ["Projects", "People & access", "History"];
/** The Organizations page, or one organization on it. `find` opens a tab already searched. */
export const organizationsHref = (id = "", view = "Projects", find = "") =>
  `/portal/organizations${id ? `?${new URLSearchParams({ account: id, ...(view === "Projects" ? {} : { view }), ...(find ? { find } : {}) })}` : ""}`;
const projectHref = (id: string, account: string, section = "") =>
  `/portal/projects/${encodeURIComponent(id)}?${new URLSearchParams({ from: "organizations", ...(account ? { account } : {}) })}${section}`;

type Go = (id: string, view?: string, find?: string) => void;
/** A real address, so it can open in a new tab, that switches in place on an ordinary click. */
function OrgLink({ to, view, find, go, children, ...rest }: { to: string; view?: string; find?: string; go: Go; children: ReactNode; className?: string; "aria-current"?: "true" }) {
  return (
    <a
      {...rest}
      href={organizationsHref(to, view, find)}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        e.preventDefault();
        go(to, view, find);
      }}
    >
      {children}
    </a>
  );
}
/** The first few of a long list, with a button for the rest. */
function Shortened<T>({ items, limit, noun, children }: { items: T[]; limit: number; noun: string; children: (item: T) => ReactNode }) {
  const [all, showAll] = useState(false);
  return (
    <>
      {(all ? items : items.slice(0, limit)).map(children)}
      {!all && items.length > limit && (
        <button type="button" className="portal-text-button org-more" onClick={() => showAll(true)}>
          {["Show all", items.length, noun].filter(Boolean).join(" ")}
        </button>
      )}
    </>
  );
}
const typeName = (org: Organization) => (org.type === "company" ? "Organization" : "Operator");
const plural = (count: number, one: string, many = one + "s") => `${count} ${count === 1 ? one : many}`;
/** Everyone who can open a project, through its client or its operator. */
const viewers = (p: Project, members: Membership[]) =>
  new Set(members.filter((m) => m.active && belongs(p, m.organizationId) && (!m.projectIds || m.projectIds.includes(p._id))).map((m) => m.email.toLowerCase())).size;

function OrgProjects(props: Group & { go: Go; name: (id: string) => string }) {
  const { org, projects, organizations, members, go, name } = props;
  const isCompany = org.type === "company";
  const [q, search] = useState("");
  const [by, setBy] = useState<"partner" | "state">("partner");
  const [state, setState] = useState("");
  // Short lists start open. A long one starts as a list of its groups.
  const [toggled, toggle] = useState<Record<string, boolean>>({});
  const states = statesOf(projects);
  const found = projects.filter((p) => (!state || stateOf(p) === state) && matches(q, searchName(p), name(isCompany ? p.operatorId : p.companyId)));
  const keyOf = (p: Project) => (by === "state" ? stateOf(p) : isCompany ? p.operatorId : p.companyId);
  const labelOf = (key: string) => (by === "state" ? STATES[key] || "No state recorded" : name(key));
  const groups = [...new Set(found.map(keyOf))]
    .map((key) => ({ key, label: labelOf(key), rows: found.filter((p) => keyOf(p) === key).sort((a, b) => titleOf(a).localeCompare(titleOf(b))) }))
    .sort((a, b) => a.label.localeCompare(b.label));
  const filtering = !!(q.trim() || state);
  const startOpen = filtering || groups.length === 1 || projects.length <= 12;
  const isOpen = (key: string) => toggled[key] ?? startOpen;
  const allOpen = groups.every((g) => isOpen(g.key));
  if (!projects.length) return <p>No active projects.</p>;
  return (
    <>
      <div className="org-filters">
        <label className="org-filter-wide">
          Find a project
          <input type="search" value={q} placeholder={isCompany ? "Project, city or operator" : "Project, city or organization"} onChange={(e) => { search(e.target.value); toggle({}); }} />
        </label>
        {(states.length > 1 || state) && (
          <label>
            State
            <select value={state} onChange={(e) => { setState(e.target.value); toggle({}); }}>
              <option value="">All states</option>
              {states.map((code) => <option key={code} value={code}>{STATES[code]}</option>)}
            </select>
          </label>
        )}
        <label>
          Group by
          <select value={by} onChange={(e) => { setBy(e.target.value as typeof by); toggle({}); }}>
            <option value="partner">{isCompany ? "Operator" : "Organization"}</option>
            <option value="state">State</option>
          </select>
        </label>
      </div>
      <div className="access-line org-count">
        <p role="status">
          {filtering ? `${found.length} of ${plural(projects.length, "project")}` : plural(projects.length, "project")}
          {by === "partner" && groups.length > 1 && ` across ${groups.length} ${isCompany ? "operators" : "organizations"}`}
        </p>
        {groups.length > 1 && (
          <button type="button" className="portal-text-button" onClick={() => toggle(Object.fromEntries(groups.map((g) => [g.key, !allOpen])))}>
            {allOpen ? "Close all" : "Open all"}
          </button>
        )}
      </div>
      {!found.length && <p>No projects match.</p>}
      <div>
        {groups.map((g) => (
          <details className="org-group" key={by + g.key} open={isOpen(g.key)}>
            <summary
              onClick={(e) => {
                e.preventDefault();
                toggle({ ...toggled, [g.key]: !isOpen(g.key) });
              }}
            >
              <strong>{g.label}</strong>
              <span>{plural(g.rows.length, "project")}</span>
            </summary>
            {isOpen(g.key) && (
              <>
                <Shortened items={g.rows} limit={25} noun="projects">
                  {(p) => {
                    const count = viewers(p, members);
                    return (
                      <div className="org-project" key={p._id}>
                        <div>
                          <Link href={projectHref(p._id, org._id)}>{titleOf(p)}</Link>
                          <small>{[placeOf(p), by === "state" && name(isCompany ? p.operatorId : p.companyId)].filter(Boolean).join(" / ")}</small>
                        </div>
                        <span>{projectPhase(p)}</span>
                        <Link className={count ? "" : "org-warn"} href={projectHref(p._id, org._id, "#contacts")}>
                          {count ? plural(count, "person", "people") : "No one yet"}
                          <span className="portal-sr-only"> can see {titleOf(p)}. Manage access</span>
                        </Link>
                      </div>
                    );
                  }}
                </Shortened>
                {by === "partner" && organizations.some((o) => o._id === g.key) && (
                  <OrgLink className="org-jump" to={g.key} go={go}>
                    Go to {g.label}&apos;s page →
                  </OrgLink>
                )}
              </>
            )}
          </details>
        ))}
      </div>
    </>
  );
}

/** Moves a project here from another organization of the same type. */
function AssignProject({ org, all, organizations, change }: { org: Organization; all: Project[]; organizations: Organization[]; change: (data: object) => Promise<void> }) {
  const [q, search] = useState("");
  const [projectId, select] = useState("");
  const field = org.type === "company" ? "companyId" : "operatorId";
  const owner = (p: Project) => organizations.find((o) => o._id === p[field])?.name;
  const candidates = all.filter((p) => !p.archived && p[field] !== org._id);
  const candidate = candidates.find((p) => p._id === projectId);
  const found = q.trim() ? candidates.filter((p) => matches(q, searchName(p), owner(p))) : [];
  return (
    <details className="org-assign">
      <summary>Move an existing project here</summary>
      {candidate ? (
        <>
          <p>
            Moving {titleOf(candidate)} removes access through {owner(candidate)} and shares its existing files and history with
            everyone who can see all projects at {org.name}. Operator approval will turn off. For synced projects, check the owner
            group in Smartsheet.
          </p>
          <div className="org-actions">
            <button
              onClick={async () => {
                if (
                  await ask({
                    title: "Move this project?",
                    detail: `${titleOf(candidate)} moves from ${owner(candidate)} to ${org.name}.`,
                    confirm: "Move project",
                  })
                )
                  void change({ action: "assign", projectId, previousId: candidate[field], version: candidate.version });
              }}
            >
              Move project
            </button>
            <button className="secondary" onClick={() => select("")}>Choose another</button>
          </div>
        </>
      ) : (
        <>
          <label>
            Which project?
            <input type="search" value={q} placeholder={`Project, city or current ${org.type === "company" ? "organization" : "operator"}`} onChange={(e) => search(e.target.value)} />
          </label>
          {q.trim() && !found.length && <p>No projects match.</p>}
          {found.slice(0, 8).map((p) => (
            <div className="access-line access-row" key={p._id}>
              <div>
                <strong>{titleOf(p)}</strong>
                <small>{[placeOf(p), owner(p)].filter(Boolean).join(" / ")}</small>
              </div>
              <button className="secondary" onClick={() => select(p._id)}>Choose</button>
            </div>
          ))}
          {found.length > 8 && <p>{found.length - 8} more match. Keep typing to narrow them down.</p>}
        </>
      )}
    </details>
  );
}

const CHANGES: Record<string, string> = {
  "revoke-invite": "Invitation revoked",
  membership: "Access updated",
  invite: "Invitation sent",
  accepted: "Invitation accepted",
  assigned: "Project added",
  unassigned: "Project removed",
};
function AccessHistory({ org, send }: { org: Organization; send: Props["send"] }) {
  const [history, show] = useState<Entry[] | null>(null);
  const [error, setError] = useState("");
  const sender = useRef(send);
  sender.current = send;
  useEffect(() => {
    let current = true;
    sender.current({ action: "history", organizationId: org._id })
      .then((result) => current && show(result.history))
      .catch((e) => current && setError(message(e)));
    return () => { current = false; };
  }, [org._id]);
  if (error) return <p role="alert">{error}</p>;
  if (!history) return <p>Loading history…</p>;
  if (!history.length) return <p>No access changes recorded yet.</p>;
  return (
    <div>
      {history.map((h, i) => (
        <div key={i} className="access-row">
          {h.email} / {CHANGES[h.action]} {h.description}
          <small>{new Date(h.at).toLocaleString()} {h.by}</small>
        </div>
      ))}
    </div>
  );
}

function OrganizationDetail(props: Group & { allProjects: Project[]; tab: string; find: string; go: Go; back: boolean; name: (id: string) => string }) {
  const { org, projects, members, invitations, staff, send, reload, tab, find, go, back } = props;
  const [notice, notify] = useState("");
  const [inviting, invite] = useState("");
  const [saves, saved] = useState(0);
  const active = members.filter((m) => m.active);
  const contacts = [
    ...new Map(
      projects
        .filter((p) => p.companyId === org._id && p.request?.contactEmail)
        .map((p) => [p.request!.contactEmail!.toLowerCase(), p]),
    ),
  ].filter(([email]) => ![...members, ...invitations].some((m) => m.email.toLowerCase() === email));
  async function change(data: object) {
    try {
      await send({ organizationId: org._id, ...data });
      await reload();
      saved(saves + 1);
      notify("Changes saved.");
    } catch (e) {
      notify(message(e));
    }
  }
  const count: Record<string, number> = { Projects: projects.length, "People & access": active.length + invitations.length };
  return (
    <div className="org-detail">
      {back && <OrgLink className="org-back" to="" go={go}>← Back to the list</OrgLink>}
      <div className="access-line">
        <div>
          <span className="portal-eyebrow">{typeName(org)}</span>
          <h2>{org.name}</h2>
        </div>
        {staff && org.active && (
          <button
            className="secondary"
            onClick={async () => {
              const name = await ask({ title: `Rename ${typeName(org).toLowerCase()}`, confirm: "Save name", reply: { label: `${typeName(org)} name`, value: org.name, maxLength: 200 } });
              if (name) void change({ action: "rename", name });
            }}
          >
            Rename
          </button>
        )}
      </div>
      {!org.active ? (
        <p>This {typeName(org).toLowerCase()} is inactive.</p>
      ) : (
        <>
          <nav className="org-tabs" aria-label={`${org.name} sections`}>
            {VIEWS.map((view) => (
              <OrgLink key={view} to={org._id} view={view} go={go} aria-current={view === tab ? "true" : undefined}>
                {view}
                {count[view] > 0 && <span>{count[view]}</span>}
              </OrgLink>
            ))}
          </nav>
          {notice && <p role="status">{notice}</p>}
          {tab === "Projects" && (
            <>
              <OrgProjects {...props} />
              {staff && <AssignProject key={saves} org={org} all={props.allProjects} organizations={props.organizations} change={change} />}
            </>
          )}
          {tab === "People & access" && (
            <>
              <People {...props} find={find} />
              {contacts.length > 0 && (
                <div>
                  <h3>Project contacts who have not been invited</h3>
                  <Shortened items={contacts} limit={10} noun="contacts">
                    {([email, p]) => (
                      <div className="access-line access-row" key={email}>
                        <div>
                          <strong>{p.request?.contactName || p.request?.contactEmail}</strong>
                          <small>{[p.request?.contactName && p.request?.contactEmail, titleOf(p)].filter(Boolean).join(" / ")}</small>
                        </div>
                        <button className="secondary" onClick={() => invite(p.request!.contactEmail!)}>Invite</button>
                      </div>
                    )}
                  </Shortened>
                </div>
              )}
              {inviting && <AccessDrawer {...props} email={inviting} close={(text) => { invite(""); notify(text || ""); }} />}
            </>
          )}
          {tab === "History" && <AccessHistory org={org} send={send} />}
        </>
      )}
    </div>
  );
}

/** What the right side shows before an organization is chosen: the ones that need someone to act. */
function NeedsAttention({ groups, go }: { groups: Group[]; go: Go }) {
  const empty = groups.filter((g) => g.org.active && g.projects.length && !g.members.some((m) => m.active) && !g.invitations.length);
  const expired = groups
    .filter((g) => g.org.active)
    .map((g) => ({ ...g, invitations: g.invitations.filter((i) => new Date(i.expiresAt) < new Date()) }))
    .filter((g) => g.invitations.length);
  return (
    <div className="org-detail org-start">
      <h2>Choose an organization or operator</h2>
      <p>Pick one from the list, or search for any organization, operator, project or person.</p>
      {expired.length > 0 && (
        <section>
          <h3>Invitations that expired</h3>
          <Shortened items={expired} limit={5} noun="">
            {(g) => (
              <div className="access-line access-row" key={g.org._id}>
                <div>
                  <strong>{g.org.name}</strong>
                  <small>{g.invitations.slice(0, 2).map((i) => i.email).join(", ")}{g.invitations.length > 2 && ` and ${g.invitations.length - 2} more`}</small>
                </div>
                <OrgLink to={g.org._id} view="People & access" go={go}>Review →</OrgLink>
              </div>
            )}
          </Shortened>
        </section>
      )}
      {empty.length > 0 && (
        <section>
          <h3>No one has been invited yet</h3>
          <Shortened items={empty} limit={5} noun="">
            {(g) => (
              <div className="access-line access-row" key={g.org._id}>
                <div>
                  <strong>{g.org.name}</strong>
                  <small>{typeName(g.org)} / {plural(g.projects.length, "project")}</small>
                </div>
                <OrgLink to={g.org._id} view="People & access" go={go}>Invite people →</OrgLink>
              </div>
            )}
          </Shortened>
        </section>
      )}
    </div>
  );
}

export default function OrganizationDirectory(props: Props & { /** Names organizations the viewer can't manage, such as a client's operators. */ name?: (id: string) => string }) {
  const { organizations, staff } = props;
  const name = props.name || ((id: string) => organizations.find((o) => o._id === id)?.name || "Not recorded");
  // The open organization lives in the address, so the browser's back button returns to the list.
  const query = useSearchParams();
  const id =
    organizations.find((o) => o._id === query?.get("account"))?._id ||
    (!staff && organizations.length === 1 ? organizations[0]._id : "");
  const view = query?.get("view") || "";
  const tab = VIEWS.includes(view) ? view : "Projects";
  const find = query?.get("find") || "";
  const org = organizations.find((o) => o._id === id);
  const [q, search] = useState("");
  const [picked, pick] = useState<Organization["type"]>(org?.type || (organizations.some((o) => o.type === "company") ? "company" : "operator"));
  const top = useRef<HTMLElement>(null);
  const type = org?.type;
  useEffect(() => { if (type) pick(type); }, [id, type]);
  const go: Go = (next, tab, text) => {
    const url = organizationsHref(next, tab, text);
    // Changing tabs inside an organization is not a page of its own.
    if (next && next === id) window.history.replaceState(null, "", url);
    else {
      window.history.pushState(null, "", url);
      if ((top.current?.getBoundingClientRect().top ?? 0) < 0) top.current?.scrollIntoView();
    }
  };
  const single = !staff && organizations.length === 1;
  const text = q.trim();
  const byName = (a: Organization, b: Organization) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name);
  const ofType = (type: string) => organizations.filter((o) => o.type === type).sort(byName);
  const listed = ofType(picked);
  const row = (o: Organization) => {
    const g = group(props, o);
    const people = g.members.filter((m) => m.active).length;
    return (
      <OrgLink key={o._id} className="org-row" to={o._id} go={go} aria-current={o._id === id ? "true" : undefined}>
        <strong>{o.name}</strong>
        <small>
          {[
            !o.active && "Inactive",
            plural(g.projects.length, "project"),
            people ? plural(people, "person", "people") : g.invitations.length ? `${g.invitations.length} invited` : "no one invited",
          ].filter(Boolean).join(" / ")}
        </small>
      </OrgLink>
    );
  };
  function results() {
    const orgs = organizations.filter((o) => matches(text, o.name)).sort(byName);
    const projects = props.projects.filter((p) => organizations.some((o) => belongs(p, o._id)) && matches(text, searchName(p), p.request?.contactName, p.request?.contactEmail));
    const people = [
      ...props.members.map((m) => ({ key: m._id, at: m.organizationId, title: m.fullName || m.email, email: m.email, words: [m.email, m.fullName, m.phone, m.position] })),
      ...props.invitations.map((i) => ({ key: i.organizationId + i.email, at: i.organizationId, title: i.email, email: i.email, words: [i.email, "invited"] })),
    ].filter((p) => organizations.some((o) => o._id === p.at) && matches(text, ...p.words));
    if (!orgs.length && !projects.length && !people.length) return <p className="org-none">Nothing matches &ldquo;{text}&rdquo;.</p>;
    return (
      <div key={text}>
        {([["company", "Organizations"], ["operator", "Operators"]] as const).map(([type, label]) => {
          const found = orgs.filter((o) => o.type === type);
          return found.length > 0 && (
            <div key={type}>
              <h3>{label} <span>{found.length}</span></h3>
              <Shortened items={found} limit={6} noun={label.toLowerCase()}>{row}</Shortened>
            </div>
          );
        })}
        {projects.length > 0 && <h3>Projects <span>{projects.length}</span></h3>}
        <Shortened items={projects} limit={6} noun="projects">
          {(p) => (
            <Link key={p._id} className="org-row" href={projectHref(p._id, id)}>
              <strong>{titleOf(p)}</strong>
              <small>{[placeOf(p), name(p.companyId)].filter(Boolean).join(" / ")}</small>
            </Link>
          )}
        </Shortened>
        {people.length > 0 && <h3>People <span>{people.length}</span></h3>}
        <Shortened items={people} limit={6} noun="people">
          {(p) => (
            <OrgLink key={p.key} className="org-row" to={p.at} view="People & access" find={p.email} go={go}>
              <strong>{p.title}</strong>
              <small>{name(p.at)}</small>
            </OrgLink>
          )}
        </Shortened>
      </div>
    );
  }
  return (
    <section ref={top} className={`org-access org-browser ${org ? "has-choice" : ""} ${single ? "is-single" : ""}`}>
      {!single && (
        <div className="org-picker">
          {staff && <Link className="org-create" href="/portal/create/company/scratch">+ Add new</Link>}
          <label>
            Search
            <input type="search" placeholder="Name, project or person" value={q} onChange={(e) => search(e.target.value)} />
          </label>
          {text ? (
            <div className="org-list">{results()}</div>
          ) : (
            <>
              <div className="org-tabs" role="group" aria-label="What to list">
                {(["company", "operator"] as const).filter((type) => ofType(type).length).map((type) => (
                  <button type="button" className="portal-text-button" key={type} aria-pressed={picked === type} onClick={() => pick(type)}>
                    {type === "company" ? "Organizations" : "Operators"}<span>{ofType(type).length}</span>
                  </button>
                ))}
              </div>
              <nav className="org-list" aria-label={picked === "company" ? "Organizations" : "Operators"}>{listed.map(row)}</nav>
            </>
          )}
        </div>
      )}
      {org ? (
        <OrganizationDetail key={`${id} ${tab} ${find}`} {...group(props, org)} allProjects={props.projects} tab={tab} find={find} go={go} back={!single} name={name} />
      ) : (
        <NeedsAttention groups={[...organizations].sort(byName).map((o) => group(props, o))} go={go} />
      )}
    </section>
  );
}
