"use client";
import Link from "next/link";
import { useState } from "react";
import type { Leftover } from "@/lib/portal/leftovers";
import { ask } from "./Ask";

const origins: Record<Leftover["origin"], string> = { import: "Imported from a file", typed: "Typed into the portal", sheet: "Was on the sheet, row since deleted", unknown: "Not recorded" };
const count = (total: number, one: string, many = `${one}s`) => `${total} ${total === 1 ? one : many}`;
export function attached(item: Leftover) {
  return [
    item.files && count(item.files, "file"), item.photos && count(item.photos, "photo"),
    item.quotes && `${count(item.quotes, "quote")}${item.approved ? ` (${item.approved} approved)` : ""}`,
    item.invoices && count(item.invoices, "QuickBooks invoice"), item.people && count(item.people, "client account"),
    item.changes && count(item.changes, "change made by a person", "changes made by people"),
  ].filter(Boolean).join(", ") || "Nothing";
}

const named = (rows: Leftover["rows"]) => rows.map((row) => `${row.name} (quote ${row.quote})`).join("; ");

function List({ items, admin, busy, onRemove }: { items: Leftover[]; admin: boolean; busy: boolean; onRemove: (chosen: Leftover[]) => Promise<void> }) {
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = items.filter((item) => picked.includes(item.id)), one = chosen.length === 1;
  const withRows = items.some((item) => item.rows.length);
  async function remove() {
    const rows = chosen.flatMap((item) => item.rows), people = chosen.reduce((total, item) => total + item.people, 0);
    const detail = [
      ...chosen.map((item) => `${item.name}. Attached to it: ${attached(item).toLowerCase()}.`),
      `${one ? "It leaves" : "They leave"} the portal with everything attached. A copy is kept, so your website administrator can bring ${one ? "it" : "them"} back.`,
      rows.length ? `${rows.length === 1 ? "This sheet row becomes its" : "These sheet rows each become their"} own project: ${named(rows)}. Files and approvals are not moved to ${rows.length === 1 ? "it" : "them"}.` : "",
      people ? `${count(people, "client account")} can open ${one ? "this project" : "these projects"} by name and will need access to any new project.` : "",
    ].filter(Boolean).join(" ");
    if (!(await ask({ title: `Remove ${count(chosen.length, "project")}?`, detail, confirm: "Remove" }))) return;
    await onRemove(chosen);
    setPicked([]);
  }
  return <>
    <div className="portal-tracker-scroll"><table>
      <thead><tr>{admin && <th scope="col"><input type="checkbox" aria-label="Choose all" checked={chosen.length === items.length} onChange={(event) => setPicked(event.target.checked ? items.map((item) => item.id) : [])} /></th>}<th scope="col">Project</th><th scope="col">Where it came from</th><th scope="col">Attached to it</th>{withRows && <th scope="col">Sheet rows shown on it</th>}</tr></thead>
      <tbody>{items.map((item) => <tr key={item.id}>
        {admin && <td><input type="checkbox" aria-label={`Choose ${item.name}`} checked={picked.includes(item.id)} onChange={(event) => setPicked((now) => event.target.checked ? [...now, item.id] : now.filter((id) => id !== item.id))} /></td>}
        <td>{item.rows.length ? <Link href={`/portal/projects/${encodeURIComponent(item.id)}`}>{item.name}</Link> : item.name}{item.client && <small>{item.client}</small>}{item.archived && item.rows.length > 0 && <small>Archived, so it is left out of the projects list</small>}</td>
        <td data-label="Came from">{origins[item.origin]}{item.addedAt && <small>{new Date(item.addedAt).toLocaleDateString([], { dateStyle: "medium" })}{item.addedBy ? ` by ${item.addedBy}` : ""}</small>}</td>
        <td data-label="Attached">{attached(item)}</td>
        {withRows && <td data-label="Sheet rows">{item.rows.map((row, index) => <div key={index}>{row.name} (quote {row.quote})</div>)}</td>}
      </tr>)}</tbody>
    </table></div>
    {admin && <div className="portal-actions"><button disabled={busy || !chosen.length} onClick={remove}>{chosen.length ? `Remove ${count(chosen.length, "project")}` : "Remove chosen projects"}</button></div>}
  </>;
}

export default function Leftovers({ items, unticked, admin, busy, onRemove }: { items: Leftover[]; unticked: string[]; admin: boolean; busy: boolean; onRemove: (chosen: Leftover[]) => Promise<void> }) {
  const off = items.filter((item) => !item.rows.length), quoteOnly = items.filter((item) => item.rows.length);
  const list = { admin, busy, onRemove }, who = admin ? "" : " An SBD administrator can remove them.";
  return <section className="portal-panel" aria-labelledby="leftovers-title">
    <h2 id="leftovers-title">Projects without their own sheet row</h2>
    {!items.length && <p>None. Every project in the portal has its own row on the sheet, so there is nothing to remove here.</p>}
    {quoteOnly.length > 0 && <>
      <h3>Attached to the sheet by a quote number</h3>
      <p>These were added to the portal another way, and ticked sheet rows with the same quote numbers are shown on them. If one was only a test, remove it and each of its sheet rows becomes its own project.{who} To keep one that has a single sheet row, open it, change its name to match the row exactly, then update from the sheet. It links to the row, and comes out of the archive if it was archived.</p>
      <List items={quoteOnly} {...list} />
    </>}
    {off.length > 0 && <>
      <h3>Not on the sheet</h3>
      <p>These are hidden from the portal because no sheet row is linked to them. To keep one, tick a row with the same community name and owner.{who}</p>
      <List items={off} {...list} />
    </>}
    {unticked.length > 0 && <p>{unticked.length === 1 ? "1 project is" : `${unticked.length} projects are`} on the sheet but hidden, because Portal Visible is not ticked: {unticked.join("; ")}.</p>}
  </section>;
}
