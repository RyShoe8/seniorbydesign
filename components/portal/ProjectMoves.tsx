"use client";
import { placeOf, searchName, titleOf } from "@/lib/portal/names";
import { accessChange, ownerField } from "@/lib/portal/project-viewers";
import type { Membership, Organization } from "@/lib/portal/types";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DisplayProject as Project } from "./PortalWorkspace";

type Shared = {
  org: Organization;
  /** Every project in the portal, not only this organization's. */
  projects: Project[];
  organizations: Organization[];
  members: Membership[];
  send: (data: unknown) => Promise<unknown>;
  reload: () => Promise<void>;
  close: (notice?: string) => void;
};
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const kind = (org: Organization) => (org.type === "company" ? "organization" : "operator");
/** What to tell staff about the sheet's Owner Group after projects changed organization. */
function sheetNote(moved: { project: Project; result: unknown }[], to: string) {
  const states = moved.map(({ project, result }) => ({ project, state: (result as { ownerGroup?: string } | undefined)?.ownerGroup }));
  const names = (state: string) => states.filter((s) => s.state === state).map((s) => titleOf(s.project)).join(", ");
  // Quotes on rows of their own keep the Owner Group they have: the portal only reads those rows.
  const quotes = states.filter((s) => s.project.sheetQuoteRows?.length).map((s) => titleOf(s.project)).join(", ");
  return [
    names("same") && "The Owner Group in Smartsheet is updated too.",
    names("off") && `Smartsheet was not changed, because sending portal edits to the sheet is turned off. Change the Owner Group there for: ${names("off")}.`,
    names("failed") && `Smartsheet could not be reached for: ${names("failed")}. The portal tries again at its next update.`,
    names("no-choice") && `The Owner Group in Smartsheet still needs changing to ${to} for: ${names("no-choice")}. The sheet may not list that name yet.`,
    quotes && `Some quotes have their own rows in Smartsheet. Change the Owner Group on those rows for: ${quotes}.`,
  ].filter(Boolean).join(" ");
}
const why = (error: unknown) => (error instanceof Error ? error.message : "Please try again.");

function Panel({ title, detail, busy, close, submit, children, footer }: { title: string; detail: string; busy: boolean; close: () => void; submit: () => void; children: ReactNode; footer: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);
  return (
    <dialog className="access-drawer" ref={dialog} aria-labelledby="move-title" onCancel={(e) => { e.preventDefault(); if (!busy) close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <header className="access-line">
          <div><h2 id="move-title">{title}</h2><p>{detail}</p></div>
          <button type="button" className="secondary" disabled={busy} onClick={close}>Cancel</button>
        </header>
        <fieldset disabled={busy}>{children}</fieldset>
        <footer>{footer}</footer>
      </form>
    </dialog>
  );
}

/** Choose one or more projects and add them to this organization or operator. */
export function AddProjects({ org, projects, organizations, members, send, reload, close }: Shared) {
  const field = ownerField(org);
  const [q, search] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const owner = (p: Project) => organizations.find((o) => o._id === p[field])?.name || "";
  const available = projects.filter((p) => !p.archived && p[field] !== org._id);
  const found = available
    .filter((p) => `${searchName(p)} ${owner(p)}`.toLowerCase().includes(q.trim().toLowerCase()))
    // A project with no operator is the likeliest one to be looking for a home.
    .sort((a, b) => Number(Boolean(owner(a))) - Number(Boolean(owner(b))) || titleOf(a).localeCompare(titleOf(b)));
  const chosen = available.filter((p) => ids.includes(p._id));
  const changes = chosen.map((p) => accessChange(p, p[field], org._id, members));
  const gain = new Set(changes.flatMap((change) => change.gain)).size, lose = new Set(changes.flatMap((change) => change.lose)).size;
  const moving = chosen.filter(owner);
  async function save() {
    setBusy(true);
    setError("");
    const failed: { id: string; text: string }[] = [], done: { project: Project; result: unknown }[] = [];
    for (const p of chosen) {
      try {
        done.push({ project: p, result: await send({ action: "assign", organizationId: org._id, projectId: p._id, previousId: p[field], version: p.version }) });
      } catch (e) { failed.push({ id: p._id, text: `${titleOf(p)} was not added: ${why(e)}` }); }
    }
    try { await reload(); } catch { /* The list catches up on its next refresh. */ }
    setBusy(false);
    if (failed.length) {
      setIds(failed.map((f) => f.id));
      setError([...failed.map((f) => f.text), sheetNote(done, org.name)].filter(Boolean).join(" "));
    } else close([chosen.length === 1 ? `${titleOf(chosen[0])} was added to ${org.name}.` : `${chosen.length} projects were added to ${org.name}.`, sheetNote(done, org.name)].filter(Boolean).join(" "));
  }
  return (
    <Panel title={`Add projects to ${org.name}`} detail="Tick each project you want to add." busy={busy} close={() => close()} submit={() => void save()}
      footer={<>
        {chosen.length > 0 && <div className="move-summary" aria-live="polite">
          <strong>{chosen.length === 1 ? titleOf(chosen[0]) : `${chosen.length} projects chosen`}</strong>
          {moving.length > 0 && <p>{moving.length === 1 ? `${titleOf(moving[0])} will move here from ${owner(moving[0])}.` : `${moving.length} of these will move here from another ${kind(org)}.`}</p>}
          <p>{gain ? `${count(gain, "more person", "more people")} at ${org.name} will be able to see ${chosen.length === 1 ? "it" : "them"}.` : `No one new at ${org.name} will see ${chosen.length === 1 ? "it" : "them"} until you give them access.`}</p>
          {lose > 0 && <p className="move-warning">{count(lose, "person", "people")} will no longer see {chosen.length === 1 ? "it" : "one or more of them"}.</p>}
          {field === "companyId" && moving.length > 0 && <p>The portal changes the Owner Group in Smartsheet for you.</p>}
        </div>}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy || !chosen.length}>{busy ? "Adding…" : chosen.length > 1 ? `Add ${chosen.length} projects` : "Add project"}</button>
      </>}>
      <label>Find a project<input type="search" value={q} placeholder={`Project, city or ${kind(org)}`} onChange={(e) => search(e.target.value)} /></label>
      <div className="access-options">
        {found.slice(0, 40).map((p) => (
          <label className="access-check" key={p._id}>
            <input type="checkbox" checked={ids.includes(p._id)} onChange={(e) => setIds(e.target.checked ? [...ids, p._id] : ids.filter((id) => id !== p._id))} />
            <span>{titleOf(p)}<small>{[placeOf(p), owner(p) ? `Now with ${owner(p)}` : `No ${kind(org)} yet`].filter(Boolean).join(" / ")}</small></span>
          </label>
        ))}
        {!found.length && <p>{available.length ? "No projects match. Check the spelling, or try the city." : `Every project is already with ${org.name}.`}</p>}
      </div>
      {found.length > 40 && <p>Showing 40 of {found.length}. Type a name above to find the rest.</p>}
      <p>Can&apos;t find it? <Link href="/portal/create/project/scratch">Create a new project</Link></p>
    </Panel>
  );
}

/** Takes one project out of this organization or operator, and says where it goes. */
export function RemoveProject({ org, project, organizations, members, send, reload, close }: Omit<Shared, "projects"> & { project: Project }) {
  const field = ownerField(org);
  const isOperator = org.type === "operator";
  const [to, setTo] = useState("");
  const [moving, setMoving] = useState(!isOperator);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const title = titleOf(project);
  const choices = organizations.filter((o) => o.type === org.type && o.active && o._id !== org._id).sort((a, b) => a.name.localeCompare(b.name));
  const target = moving ? choices.find((o) => o._id === to) : undefined;
  const { gain, lose } = accessChange(project, org._id, target?._id || "", members);
  const ready = target || !moving;
  async function save() {
    setBusy(true);
    setError("");
    const same = { projectId: project._id, previousId: project[field], version: project.version };
    try {
      const result = await send(target ? { ...same, action: "assign", organizationId: target._id } : { ...same, action: "unassign", organizationId: org._id });
      await reload();
      close(target ? [`${title} was moved from ${org.name} to ${target.name}.`, sheetNote([{ project, result }], target.name)].filter(Boolean).join(" ") : `${title} was removed from ${org.name}. It has no operator now.`);
    } catch (e) {
      setError(why(e));
      setBusy(false);
    }
  }
  return (
    <Panel title={`Remove ${title}?`} detail={`It will no longer be with ${org.name}. The project and its files are not deleted.`} busy={busy} close={() => close()} submit={() => void save()}
      footer={<>
        {ready && <div className="move-summary" aria-live="polite">
          <p className={lose.length ? "move-warning" : ""}>{lose.length ? `${count(lose.length, "person", "people")} will no longer see this project.` : "No one will lose access to this project."}</p>
          {target && gain.length > 0 && <p>{count(gain.length, "person", "people")} at {target.name} will be able to see it.</p>}
          {target && !isOperator && <p>The portal changes the Owner Group in Smartsheet for you.</p>}
        </div>}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy || !ready}>{busy ? "Saving…" : target ? "Move project" : isOperator && !moving ? "Remove project" : `Choose an ${kind(org)} first`}</button>
      </>}>
      {isOperator ? <>
        <strong>What should happen to it?</strong>
        <label className="access-check"><input type="radio" name="after" checked={!moving} onChange={() => setMoving(false)} />Leave it without an operator for now</label>
        <label className="access-check"><input type="radio" name="after" checked={moving} onChange={() => setMoving(true)} />Move it to another operator</label>
      </> : <p>Every project belongs to an organization, so choose where this one should go.</p>}
      {moving && <label>{isOperator ? "New operator" : "New organization"}
        <select value={to} onChange={(e) => setTo(e.target.value)}>
          <option value="">Choose an {kind(org)}</option>
          {choices.map((o) => <option key={o._id} value={o._id}>{o.name}</option>)}
        </select>
      </label>}
    </Panel>
  );
}
