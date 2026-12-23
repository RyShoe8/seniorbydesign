"use client";
import { placeOf, searchName, titleOf } from "@/lib/portal/names";
import { ask } from "./Ask";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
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

function People(props: Group) {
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
  const [q, search] = useState("");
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
      {people.map((m) => (
        <div className="access-line access-row" key={m._id}>
          <div>
            <strong>{m.fullName || m.email}</strong>
            {m.fullName && <small>{m.email}</small>}
            <small>{[m.position, m.phone].filter(Boolean).join(" / ")}</small>
            <small>
              {m.active ? "Active" : "Disabled"} /{" "}
              {m.role === "admin" ? "Administrator" : "Member"} /{" "}
              {scopeText(m.projectIds)}
            </small>
            {m.projectIds && (
              <small>
                {projects
                  .filter((p) => m.projectIds!.includes(p._id))
                  .map(titleOf)
                  .join(", ")}
              </small>
            )}
          </div>
          {staff || actorId !== m.userId ? (
            <button className="secondary" onClick={() => edit({ member: m })}>
              Edit access
            </button>
          ) : (
            <span>You</span>
          )}
        </div>
      ))}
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
            {i.projectIds && (
              <small>
                {projects
                  .filter((p) => i.projectIds!.includes(p._id))
                  .map(titleOf)
                  .join(", ")}
              </small>
            )}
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

const VIEWS = ["Overview", "Projects", "People & access"];
/** The Organizations page, or one organization on it. */
export const organizationsHref = (id = "", view = "Overview") =>
  `/portal/organizations${id ? `?${new URLSearchParams({ account: id, ...(view === "Overview" ? {} : { view }) })}` : ""}`;

export default function OrganizationDirectory(props: Props) {
  const { organizations, staff, send, reload } = props;
  // The open organization lives in the address, so the browser's back button returns to the list.
  const query = useSearchParams();
  const id =
    organizations.find((o) => o._id === query?.get("account"))?._id ||
    (!staff && organizations.length === 1 ? organizations[0]._id : "");
  const view = query?.get("view") || "";
  const tab = VIEWS.includes(view) ? view : "Overview";
  const [q, search] = useState("");
  const [projectId, select] = useState("");
  const [history, show] = useState<Entry[]>([]);
  const [notice, notify] = useState("");
  const org = organizations.find((o) => o._id === id);
  useEffect(() => {
    search("");
    select("");
    notify("");
    show([]);
  }, [id, tab]);
  function navigate(next: string, tab = "Overview") {
    const url = organizationsHref(next, tab);
    // Changing tabs inside an organization is not a page of its own.
    if (next && next === id) window.history.replaceState(null, "", url);
    else window.history.pushState(null, "", url);
  }
  if (!org) {
    const found = organizations.filter((o) =>
      matches(
        q,
        o.name,
        o.type,
        ...props.members
          .filter((m) => m.organizationId === o._id)
          .flatMap((m) => [m.email, m.fullName, m.phone, m.position]),
        ...props.invitations
          .filter((i) => i.organizationId === o._id)
          .map((i) => i.email),
        ...props.projects
          .filter((p) => belongs(p, o._id))
          .flatMap((p) => [
            searchName(p),
            p.request?.contactName,
            p.request?.contactEmail,
          ]),
      ),
    );
    return (
      <section className="org-access">
        <div className="access-line">
          <label>
            Find an organization
            <input
              type="search"
              placeholder="Organization, person or project"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
          </label>
          {staff && (
            <Link href="/portal/create/company/scratch">
              Create organization
            </Link>
          )}
        </div>
        {!found.length && <p>No matching organizations.</p>}
        {found.map((o) => {
          const g = group(props, o);
          return (
            <div key={o._id} className="portal-panel access-line">
              <div>
                <small>
                  {o.type === "company" ? "Client company" : "Operator"}
                  {!o.active && " / Inactive"}
                </small>
                <h3>{o.name}</h3>
                <small>
                  {g.projects.length} projects /{" "}
                  {g.members.filter((m) => m.active).length} active /{" "}
                  {g.invitations.length} invited
                </small>
              </div>
              <div className="access-line">
                <button className="secondary" onClick={() => navigate(o._id)}>
                  Overview
                </button>
                <button onClick={() => navigate(o._id, "People & access")}>
                  People &amp; access
                </button>
              </div>
            </div>
          );
        })}
      </section>
    );
  }
  const g = group(props, org);
  const field = org.type === "company" ? "companyId" : "operatorId";
  const candidate = props.projects.find(
    (p) => p._id === projectId && !p.archived && p[field] !== id,
  );
  const previous = organizations.find((o) => o._id === candidate?.[field]);
  const contacts = g.projects.filter(
    (p) =>
      p.companyId === id &&
      p.request?.contactEmail &&
      !g.members.some(
        (m) => m.email.toLowerCase() === p.request?.contactEmail?.toLowerCase(),
      ),
  );
  async function change(data: object) {
    try {
      await send({ organizationId: id, ...data });
      await reload();
      select("");
      notify("Changes saved.");
    } catch (e) {
      notify(message(e));
    }
  }
  return (
    <section className="org-access portal-panel">
      {(staff || organizations.length > 1) && (
        <button className="secondary" onClick={() => navigate("")}>
          Back to organizations
        </button>
      )}
      <div className="access-line">
        <h2>{org.name}</h2>
        {staff && org.active && (
          <button
            className="secondary"
            onClick={async () => {
              const name = await ask({ title: "Rename organization", confirm: "Save name", reply: { label: "Organization name", value: org.name, maxLength: 200 } });
              if (name) void change({ action: "rename", name });
            }}
          >
            Rename
          </button>
        )}
      </div>
      {!org.active ? (
        <p>This organization is inactive.</p>
      ) : (
        <>
          <div className="access-line access-tabs">
            {VIEWS.map((t) => (
              <button
                className={t === tab ? "" : "secondary"}
                aria-pressed={t === tab}
                key={t}
                onClick={() => navigate(id, t)}
              >
                {t}
              </button>
            ))}
          </div>
          {notice && <p role="status">{notice}</p>}
          {tab === "Overview" && (
            <>
              <p>
                {org.type === "company" ? "Client company" : "Operator"} /{" "}
                {g.projects.length} projects /{" "}
                {g.members.filter((m) => m.active).length} active people /{" "}
                {g.invitations.length} invitations
              </p>
              <p>
                Choose Projects to see what belongs to this organization. Choose
                People &amp; access to invite someone or change what they can
                see.
              </p>
              {contacts.length > 0 && (
                <>
                  <h3>Project contacts without a membership</h3>
                  {contacts.map((p) => (
                    <p key={p._id}>
                      {titleOf(p)} / {p.request?.contactName} /{" "}
                      {p.request?.contactEmail}
                    </p>
                  ))}
                </>
              )}
              <button
                className="secondary"
                onClick={async () => {
                  try {
                    const result = await send({
                      action: "history",
                      organizationId: id,
                    });
                    show(result.history);
                    notify(
                      result.history.length
                        ? ""
                        : "No access changes recorded yet.",
                    );
                  } catch (e) {
                    notify(message(e));
                  }
                }}
              >
                View access history
              </button>
              {history.map((h, i) => (
                <div key={i} className="access-row">
                  {h.email} /{" "}
                  {
                    (
                      {
                        "revoke-invite": "Invitation revoked",
                        membership: "Access updated",
                        invite: "Invitation sent",
                        accepted: "Invitation accepted",
                        assigned: "Project added",
                        unassigned: "Project removed",
                      } as Record<string, string>
                    )[h.action]
                  }{" "}
                  {h.description}
                  <small>
                    {new Date(h.at).toLocaleString()} {h.by}
                  </small>
                </div>
              ))}
            </>
          )}
          {tab === "People & access" && <People {...g} />}
          {tab === "Projects" && (
            <>
              {staff && (
                <details>
                  <summary>Assign an existing project</summary>
                  <label>
                    Change the {org.type} to {org.name}
                    <select
                      value={projectId}
                      onChange={(e) => select(e.target.value)}
                    >
                      <option value="">Choose a project</option>
                      {props.projects
                        .filter((p) => !p.archived && p[field] !== id)
                        .map((p) => (
                          <option value={p._id} key={p._id}>
                            {titleOf(p)} / {placeOf(p)} /{" "}
                            {
                              organizations.find((o) => o._id === p[field])
                                ?.name
                            }
                          </option>
                        ))}
                    </select>
                  </label>
                  {candidate && (
                    <>
                      <p>
                        Moving {titleOf(candidate)} removes access through{" "}
                        {previous?.name} and shares its existing files and
                        history with everyone who can see all projects at{" "}
                        {org.name}. Operator approval will turn off. For synced
                        projects, check the owner group in Smartsheet.
                      </p>
                      <button
                        onClick={async () => {
                          if (
                            await ask({
                              title: "Move this project?",
                              detail: `${titleOf(candidate)} moves from ${previous?.name} to ${org.name}.`,
                              confirm: "Move project",
                            })
                          )
                            void change({
                              action: "assign",
                              projectId,
                              previousId: candidate[field],
                              version: candidate.version,
                            });
                        }}
                      >
                        Confirm transfer
                      </button>
                    </>
                  )}
                </details>
              )}
              <input
                type="search"
                aria-label="Find projects"
                placeholder="Find projects"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
              {!g.projects.length && <p>No active projects.</p>}
              {g.projects
                .filter((p) => matches(q, searchName(p)))
                .map((p) => (
                  <div className="access-line access-row" key={p._id}>
                    <div>
                      <strong>{titleOf(p)}</strong>
                      <small>{placeOf(p)}</small>
                    </div>
                    <Link href={`/portal/projects/${encodeURIComponent(p._id)}?${new URLSearchParams({ from: "organizations", account: id })}#contacts`}>
                      Manage project access
                    </Link>
                  </div>
                ))}
            </>
          )}
        </>
      )}
    </section>
  );
}
