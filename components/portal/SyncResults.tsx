import type { ReactNode } from "react";

export interface SyncEntry {
  project: string; rowNumber?: number; action: string; portal: string[]; sheetCells: number; issues: string[];
  differences: { field: string; kind: "changed-in-portal" | "blank-in-sheet" }[];
  current: boolean; moved: boolean; hidden: boolean;
}
export interface SyncResult {
  plan: SyncEntry[];
  skipped: { rowId: number; rowNumber?: number; project: string; missing: string[] }[];
  missingColumns: string[];
  applied: boolean;
  writesEnabled: boolean;
}

const actionLabel: Record<string, string> = { create: "Add to portal", update: "Update", link: "Link to project", unlink: "Unlink: row was deleted", quote: "Add to quote" };
const count = (total: number, one: string, many = `${one}s`) => `${total} ${total === 1 ? one : many}`;
const list = (names: string[]) => names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0];

/** What a row did or would do, in words. */
export function rowResult(entry: SyncEntry) {
  if (entry.hidden) return entry.current ? "Hidden from the portal" : `${actionLabel[entry.action]}, hidden from the portal`;
  if (entry.current) return entry.issues.length ? "Needs attention" : entry.differences.some((difference) => difference.kind === "changed-in-portal") ? "Different from the sheet" : "Up to date";
  return actionLabel[entry.action] || entry.action;
}
export function rowNotes(entry: SyncEntry) {
  const fields = (kind: string) => entry.differences.filter((difference) => difference.kind === kind).map((difference) => difference.field);
  const changed = fields("changed-in-portal"), blank = fields("blank-in-sheet");
  return [
    ...entry.issues,
    ...(entry.hidden ? ["Tick Portal Visible on the sheet to show it in the portal"] : []),
    ...(changed.length ? [`Changed in the portal, so different from the sheet: ${list(changed)}`] : []),
    ...(blank.length ? [`Blank in the sheet, so the portal keeps its own value: ${list(blank)}`] : []),
  ];
}
/** A blank cell is common and harmless; anything else noted on a matching row deserves a look. */
const needsLook = (entry: SyncEntry) => !entry.current || entry.hidden || entry.issues.length > 0 || entry.differences.some((difference) => difference.kind === "changed-in-portal");

function Rows({ entries, writesEnabled }: { entries: SyncEntry[]; writesEnabled: boolean }): ReactNode {
  return <div className="portal-tracker-scroll"><table>
    <thead><tr><th scope="col">Project</th><th scope="col">Result</th><th scope="col">Changes in the portal</th><th scope="col">Changes in the sheet</th><th scope="col">Notes</th></tr></thead>
    <tbody>{entries.map((entry, index) => <tr key={index}>
      <td>{entry.project}{entry.rowNumber ? <small>Row {entry.rowNumber}</small> : null}</td>
      <td data-label="Result">{rowResult(entry)}</td>
      <td data-label="Changes in the portal">{entry.portal.join(", ") || "None"}</td>
      <td data-label="Changes in the sheet">{entry.sheetCells ? `${entry.sheetCells}${writesEnabled ? "" : " not sent, because sending edits to the sheet is off"}` : "None"}</td>
      <td>{rowNotes(entry).map((note) => <div key={note}>{note}</div>)}</td>
    </tr>)}</tbody>
  </table></div>;
}

export default function SyncResults({ result }: { result: SyncResult }) {
  const { plan, skipped, missingColumns, applied, writesEnabled } = result;
  const look = plan.filter(needsLook), matching = plan.filter((entry) => !needsLook(entry));
  const changes = plan.filter((entry) => !entry.current).length, moved = plan.filter((entry) => entry.moved).length;
  return <>
    <h3>{applied ? "Update finished" : "Preview"}</h3>
    <p role="status">
      {applied ? "" : "Nothing has been changed yet. "}
      {changes ? `${count(changes, "row")} ${applied ? "had" : changes === 1 ? "has" : "have"} something to update` : `Nothing to update in ${count(plan.length, "row")}`}{plan.length > changes && changes ? `, and ${count(plan.length - changes, "row")} ${plan.length - changes === 1 ? "needs" : "need"} no update` : ""}.
      {!applied && moved > 0 && ` Update now would also refresh the sheet row number and link for ${count(moved, "project")}.`}
    </p>
    {look.length > 0 && <Rows entries={look} writesEnabled={writesEnabled} />}
    {matching.length > 0 && <details className="portal-sync-help">
      <summary>{count(matching.length, "row")} up to date</summary>
      <div className="portal-tracker-scroll"><table>
        <thead><tr><th scope="col">Project</th><th scope="col">Notes</th></tr></thead>
        <tbody>{matching.map((entry, index) => <tr key={index}>
          <td>{entry.project}{entry.rowNumber ? <small>Row {entry.rowNumber}</small> : null}</td>
          <td>{[...(entry.action === "quote" ? [`Shown under ${entry.portal.join(", ").replace(/^Quote/, "quote")}`] : []), ...rowNotes(entry)].map((note) => <div key={note}>{note}</div>)}</td>
        </tr>)}</tbody>
      </table></div>
    </details>}
    {skipped.length > 0 && <>
      <h3>Ticked, but not in the portal</h3>
      <ul>{skipped.map((row) => <li key={row.rowId}><strong>{row.project || "Unnamed row"}</strong>{row.rowNumber ? ` (row ${row.rowNumber})` : ""}: fill in {list(row.missing)} on the sheet to bring it in, or untick Portal Visible.</li>)}</ul>
    </>}
    {missingColumns.length > 0 && <p className="portal-muted">These are not updated because the sheet has no column for them: {missingColumns.join(", ")}. If one should be, check whether its column was renamed.</p>}
  </>;
}
