import { splitLocation } from "../portal/names";

/** Browser-safe column metadata. Verified against FIELD_MAP by the Smartsheet tests. */
export const FIELD_HINTS: Record<string, { columns: string[]; pullOnly: boolean }> = {
  "name": {
    "columns": [
      "Community Name"
    ],
    "pullOnly": false
  },
  "company": {
    "columns": [
      "Owner Group"
    ],
    "pullOnly": true
  },
  "location": {
    "columns": [
      "City",
      "State"
    ],
    "pullOnly": true
  },
  "address": {
    "columns": [
      "Address"
    ],
    "pullOnly": true
  },
  "summary": {
    "columns": [
      "Portal Summary"
    ],
    "pullOnly": false
  },
  "archived": {
    "columns": [
      "Portal Visible"
    ],
    "pullOnly": true
  },
  "request.projectPhase": {
    "columns": [
      "Project Phase"
    ],
    "pullOnly": false
  },
  "request.sheetStatus": {
    "columns": [
      "Status"
    ],
    "pullOnly": true
  },
  "request.stage": {
    "columns": [
      "Status"
    ],
    "pullOnly": true
  },
  "payment": {
    "columns": [
      "Status"
    ],
    "pullOnly": true
  },
  "request.type": {
    "columns": [
      "Project Type"
    ],
    "pullOnly": true
  },
  "request.summary": {
    "columns": [
      "Scope",
      "Request"
    ],
    "pullOnly": false
  },
  "request.receivedAt": {
    "columns": [
      "Date Requested"
    ],
    "pullOnly": true
  },
  "request.assignedTo": {
    "columns": [
      "Assigned to"
    ],
    "pullOnly": true
  },
  "request.quotedAmount": {
    "columns": [
      "Approved Budget"
    ],
    "pullOnly": false
  },
  "request.quoteReference": {
    "columns": [
      "Quote No"
    ],
    "pullOnly": false
  },
  "request.contactName": {
    "columns": [
      "Client Contact"
    ],
    "pullOnly": false
  },
  "request.internalNotes": {
    "columns": [
      "Notes"
    ],
    "pullOnly": true
  },
  "filesFolder": {
    "columns": [
      "Portal Files Folder",
      "Files Folder",
      "SharePoint Folder"
    ],
    "pullOnly": true
  },
  "request.clientNotes": {
    "columns": [
      "Client Notes",
      "Client Note"
    ],
    "pullOnly": true
  },
  "milestones.contractSigned": {
    "columns": [
      "FFE Contract Executed"
    ],
    "pullOnly": true
  },
  "milestones.bolFinal": {
    "columns": [
      "BOL Complete Date"
    ],
    "pullOnly": true
  },
  "install": {
    "columns": [
      "SBD install week"
    ],
    "pullOnly": false
  }
};

const aliases: Record<string, string> = {
  companyId: "company", requestSummary: "request.summary", type: "request.type",
  stage: "request.stage", phase: "request.projectPhase", paymentDetail: "payment",
  receivedAt: "request.receivedAt", assignedTo: "request.assignedTo",
  quotedAmount: "request.quotedAmount", quoteReference: "request.quoteReference",
  contractSigned: "milestones.contractSigned", bolFinal: "milestones.bolFinal",
  contactName: "request.contactName", clientNotes: "request.clientNotes",
};

const PREFIX = "smartsheet:", COLUMN = "column:";
/** Marks a field with where its value comes from. The staff tooltip turns it into words with describeSource. */
export const smartsheetHint = (field = "") => PREFIX + (aliases[field] || field);
/** Marks a value shown straight from one column of the project's row. */
export const columnHint = (title: string) => COLUMN + title;

/**
 * How a field's portal value compares with its cell at the last sync.
 * `empty` is blank on both sides; `blank` is filled only in the portal;
 * `unread` holds something the portal cannot use, such as "N/A" for a date;
 * `missing` means the sheet has no such column.
 */
export type SourceState = "sheet" | "changed" | "blank" | "empty" | "unread" | "missing";
export interface SheetSource {
  rowNumber?: number;
  rowUrl?: string;
  fields: Record<string, { state: SourceState; columns: string[]; /** The cell's own words, when the portal cannot use them. */ written?: string }>;
  /** Set when the request summary is a copy of another column, taken when the project was linked. */
  summaryFrom?: string;
}
type Place = { rowId?: number; rowNumber?: number; rowUrl?: string };
export interface SourceProject {
  name?: string;
  /** The name as the portal shows it, when that differs from the sheet's. */
  title?: string;
  state?: string;
  location?: string;
  install?: string | null;
  summary?: string;
  request?: { sheetStatus?: string; quoteReference?: string; summary?: string };
  scopes: { quote: string }[];
  sheetSource?: SheetSource;
  /** Matched QuickBooks invoices. One that went out decides the payment status. */
  invoices?: { state: string }[];
  sheetQuoteRows?: (Place & { quote: string; install?: string })[];
}
export interface SourceDescription { title: string; text: string; links: { label: string; url: string }[] }

const cellName = (columns: string[], row: Place, joiner = " + ") => `${columns.join(joiner)}${row.rowNumber ? `, row ${row.rowNumber}` : ""}`;
const rowLinks = (rows: Place[]) => rows.flatMap((row) => row.rowUrl ? [{ label: `Open ${row.rowNumber ? `row ${row.rowNumber}` : "this row"} in Smartsheet`, url: row.rowUrl }] : []);
const fromCell = (columns: string[], row: Place, text = "Read from this Smartsheet cell."): SourceDescription => ({
  title: cellName(columns, row),
  text: row.rowNumber ? text : `${text} The row number appears after the next Smartsheet sync.`,
  links: rowLinks([row]),
});
const inPortal = (text: string, rows: Place[] = []): SourceDescription => ({ title: "Set in the portal", text, links: rowLinks(rows) });

/** Puts a field's source into words: the exact cell when it came from Smartsheet, or why it did not. */
export function describeSource(source: string, project?: SourceProject, quoteRowId?: number): SourceDescription {
  const quoteRows = project?.sheetQuoteRows || [];
  const quoteRow = quoteRowId === undefined ? undefined : quoteRows.find((row) => row.rowId === quoteRowId);
  const sheet = project?.sheetSource;
  if (source.startsWith(COLUMN)) return fromCell([source.slice(COLUMN.length)], quoteRow || sheet || {});
  if (!source.startsWith(PREFIX)) {
    const [, title, text] = /^(SharePoint|Portal): ([\s\S]*)$/.exec(source) || [];
    return { title: title === "Portal" ? "Set in the portal" : title || "Source", text: text || source, links: [] };
  }
  let key = source.slice(PREFIX.length);
  if (quoteRow) return fromCell(FIELD_HINTS[key]?.columns || [key], quoteRow);
  if (key === "payment" && project?.invoices?.some((invoice) => !["draft", "void"].includes(invoice.state)))
    return { title: "QuickBooks", text: "Set from this project's QuickBooks invoices. A status confirmed by hand stays until an invoice changes.", links: [] };
  // The stage people read is the sheet's Status, word for word, whenever there is one.
  if (key === "request.stage" && project?.request?.sheetStatus) key = "request.sheetStatus";
  // A project's state is taken from the front of its name, or from its location when the name has none.
  if (key === "state") {
    key = splitLocation(project?.location).state === project?.state ? "location" : "name";
    if (key === "location" && sheet?.fields.location?.state === "sheet") return fromCell(["State"], sheet);
  }
  // Where a project is falls back to the state in its name while City and State are blank.
  if (key === "place") key = !project?.location && project?.state ? "name" : "location";
  // What the client asked for is shown only when it says more than the project's name.
  if (key === "requested") {
    const own = (value?: string) => Boolean(value?.trim()) && value!.trim().toLowerCase() !== project?.name?.trim().toLowerCase();
    if (!own(project?.request?.summary)) {
      if (project && !own(project.summary)) return { title: "Nothing entered", text: `Type it under Edit project details${sheet ? `, or fill in ${cellName(["Portal Summary"], sheet)} in Smartsheet` : ""}.`, links: sheet ? rowLinks([sheet]) : [] };
      key = "summary";
    } else key = "request.summary";
  }
  if (key === "projectInstall") {
    key = "install";
    // With no date of its own, a project shows the soonest one from its quote rows.
    const soonest = project?.install ? undefined : quoteRows.filter((row) => row.install).sort((a, b) => a.install!.localeCompare(b.install!))[0];
    if (soonest) return fromCell(FIELD_HINTS.install.columns, soonest, `Read from the row for quote ${soonest.quote}, the soonest date on this project.`);
  }
  if (key === "quotes") {
    key = "request.quoteReference";
    if (project?.scopes.length) {
      const same = (a = "", b = "") => a.trim().toLowerCase() === b.trim().toLowerCase();
      const own = sheet?.fields[key]?.state === "sheet" && project.scopes.some((scope) => same(scope.quote, project.request?.quoteReference)) ? [sheet] : [];
      const rows: Place[] = [...own, ...quoteRows.filter((row) => project.scopes.some((scope) => same(scope.quote, row.quote)))];
      if (!rows.length) return inPortal("These quotes were added in the portal.");
      const numbers = rows.flatMap((row) => row.rowNumber ? [row.rowNumber] : []);
      return { title: `Quote No${numbers.length ? `, row${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")}` : ""}`, text: "Quotes are added in the portal and matched to these Smartsheet cells.", links: rowLinks(rows) };
    }
  }
  const mapping = FIELD_HINTS[key];
  if (!mapping) return inPortal(key === "operator" || key === "operatorId" ? "Smartsheet has no operator column. New projects start with the Owner Group as operator." : "This does not come from Smartsheet.");
  const names = mapping.columns.join(key === "location" ? " + " : " or ");
  if (!project) return inPortal(`Once a project is linked to Smartsheet, this can come from ${names}.`);
  if (!sheet) return inPortal("This project has no Smartsheet row of its own.");
  if (key === "request.summary" && sheet.summaryFrom) return fromCell([sheet.summaryFrom], sheet, "Copied from this Smartsheet cell when the project was linked. Later changes to the cell do not update it.");
  const { state, columns, written } = sheet.fields[key] || { state: "missing" as const, columns: mapping.columns, written: undefined };
  const cell = cellName(columns, sheet, key === "location" ? " + " : " or ");
  switch (state) {
    case "sheet": return fromCell(columns, sheet, key === "archived" ? "Read from this Smartsheet cell. Unticked there means archived here."
      : key === "name" && project.title && project.title !== project.name ? `The sheet says “${project.name}”. The portal shows its state separately and tidies the name.`
      : key === "request.sheetStatus" && project.request?.sheetStatus ? `The sheet says “${project.request.sheetStatus}”.` : undefined);
    case "empty": return fromCell(columns, sheet, "This Smartsheet cell is blank.");
    case "unread": return { ...fromCell(columns, sheet), text: `This Smartsheet cell says “${written}”, which the portal can’t use here.` };
    case "changed": return inPortal(`Smartsheet has a different value in ${cell}.`, [sheet]);
    case "blank":
      if (key === "payment" || key === "request.stage") return inPortal(`${cell} in Smartsheet does not set this.`, [sheet]);
      if (key === "request.receivedAt") return inPortal(`${cell} is blank in Smartsheet, so this is the day the project was linked, or a date typed here.`, [sheet]);
      return inPortal(`${cell} is blank in Smartsheet.`, [sheet]);
    default:
      return inPortal(key === "request.summary"
        ? "Typed here, or copied from an earlier Portal Summary or Community Name when the project was linked."
        : `The sheet has no ${names} column.`, [sheet]);
  }
}
