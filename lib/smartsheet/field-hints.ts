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
  contactName: "request.contactName", clientNotes: "request.clientNotes",
};

export function smartsheetHint(field = ""): string {
  const key = aliases[field] || field;
  const mapping = FIELD_HINTS[key];
  if (!mapping) return "Portal only — no Smartsheet column mapping.";
  const columns = mapping.columns.join(key === "location" ? " + " : " or ");
  const direction = mapping.pullOnly
    ? "Read from Smartsheet; portal edits do not write to this column."
    : "Reads from the linked sheet column. Portal-to-sheet updates require return syncing to be enabled.";
  return `Smartsheet: ${columns}. ${direction}${key === "archived" ? " Archive is the inverse of Portal Visible." : ""}`;
}
