// Works out, for staff, which Smartsheet cell each portal value came from.
import type { Project } from "../portal/types";
import type { SheetSource, SourceState } from "./field-hints";
import { FIELD_MAP, type SyncValue } from "./mapping";

const plain = (value: string) => value.toLowerCase().replace(/[^a-z0-9%#]+/g, " ").trim();
const blank = (value: SyncValue | undefined) => value === null || value === undefined || value === "";

export function sheetSource(project: Omit<Project, "documents" | "spaces">, orgName: (id: string) => string | null): SheetSource | undefined {
  const link = project.smartsheet;
  if (!link) return undefined;
  const ctx = { orgName, orgId: (name: string) => name };
  const titles = Object.keys(link.details || {});
  const fields: SheetSource["fields"] = {};
  for (const field of FIELD_MAP) {
    const cell = link.snapshot[field.key], value = field.read(project as Project, ctx);
    // Companies are matched loosely, so "RenewREIT" on the sheet is "ReNew REIT" here.
    const same = field.key === "company"
      ? String(cell ?? "").toLowerCase().replace(/[^a-z0-9]/g, "") === String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")
      : cell === value;
    const state: SourceState = !(field.key in link.snapshot) ? "missing" : blank(cell) ? (blank(value) ? "empty" : "blank") : same ? "sheet" : "changed";
    // Some fields accept several column names; the one filled in on this row is the one that was read.
    const used = field.fromRow ? undefined : field.columns.flatMap((name) => titles.filter((title) => plain(title) === plain(name)))[0];
    fields[field.key] = { state, columns: used ? [used] : field.columns };
  }
  const summary = project.request?.summary || project.summary;
  const summaryFrom = !summary || ["sheet", "changed"].includes(fields["request.summary"].state) ? undefined
    : summary === link.snapshot.summary ? "Portal Summary" : summary === link.snapshot.name ? "Community Name" : undefined;
  return { rowNumber: link.rowNumber, rowUrl: link.rowUrl, fields, ...(summaryFrom ? { summaryFrom } : {}) };
}
