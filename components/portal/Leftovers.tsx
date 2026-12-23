"use client";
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

export default function Leftovers({ items, unticked, admin, busy, onRemove }: { items: Leftover[]; unticked: string[]; admin: boolean; busy: boolean; onRemove: (chosen: Leftover[]) => Promise<void> }) {
  const [picked, setPicked] = useState<string[]>([]);
  const chosen = items.filter((item) => picked.includes(item.id));
  async function remove() {
    if (!(await ask({ title: `Remove ${count(chosen.length, "project")}?`, detail: `${chosen.map((item) => item.name).join("; ")}. ${chosen.length === 1 ? "It leaves" : "They leave"} the portal. A copy is kept, so your website administrator can bring ${chosen.length === 1 ? "it" : "them"} back.`, confirm: "Remove" }))) return;
    await onRemove(chosen);
    setPicked([]);
  }
  return <section className="portal-panel" aria-labelledby="leftovers-title">
    <h2 id="leftovers-title">Projects not on the sheet</h2>
    {!items.length ? <p>None. Every project in the portal is linked to a row on the sheet, so there is nothing to remove here.</p> : <>
    <p>These are hidden from the portal because no Smartsheet row is linked to them. {admin ? "Check each one, then remove any you don’t need." : "An SBD administrator can remove them."} To keep one, tick a row with the same community name and owner.</p>
    <div className="portal-tracker-scroll"><table>
      <thead><tr>{admin && <th scope="col"><input type="checkbox" aria-label="Choose all" checked={chosen.length === items.length} onChange={(event) => setPicked(event.target.checked ? items.map((item) => item.id) : [])} /></th>}<th scope="col">Project</th><th scope="col">Where it came from</th><th scope="col">Attached to it</th></tr></thead>
      <tbody>{items.map((item) => <tr key={item.id}>
        {admin && <td><input type="checkbox" aria-label={`Choose ${item.name}`} checked={picked.includes(item.id)} onChange={(event) => setPicked((now) => event.target.checked ? [...now, item.id] : now.filter((id) => id !== item.id))} /></td>}
        <td>{item.name}{item.client && <small>{item.client}</small>}</td>
        <td data-label="Came from">{origins[item.origin]}{item.addedAt && <small>{new Date(item.addedAt).toLocaleDateString([], { dateStyle: "medium" })}{item.addedBy ? ` by ${item.addedBy}` : ""}</small>}</td>
        <td data-label="Attached">{attached(item)}</td>
      </tr>)}</tbody>
    </table></div>
    {admin && <div className="portal-actions"><button disabled={busy || !chosen.length} onClick={remove}>{chosen.length ? `Remove ${count(chosen.length, "project")}` : "Remove chosen projects"}</button></div>}
    </>}
    {unticked.length > 0 && <p>{unticked.length === 1 ? "1 project is" : `${unticked.length} projects are`} on the sheet but hidden, because Portal Visible is not ticked: {unticked.join("; ")}.</p>}
  </section>;
}
