/** What each recorded project event is called on screen. */
const ACTIVITY_LABELS: Record<string, string> = {
  "project-created": "Project created",
  "project-updated": "Project updated",
  "warehouse-updated": "Bill of lading updated",
  "smartsheet-sync": "Updated from Smartsheet",
  "quickbooks-sync": "Payment updated from QuickBooks",
  import: "Imported",
  approve: "Quote approved",
  "request-changes": "Changes requested",
  reopen: "Quote reopened for review",
  "add-quote": "Quote added",
  "add-quote-document": "Quote document attached",
  "bind-quote": "Revised quote published",
  "send-quote": "Quote sent to client",
  "remove-quote-file": "Quote file removed from the list",
  "restore-quote-file": "Quote file put back on the list",
  "files-imported": "Files added",
  "document-hidden": "Document hidden from clients",
  "document-shown": "Document shown to clients",
  "submit-request": "Request submitted",
  "update-request": "Request updated",
  status: "Status changed",
  "operator-authority": "Operator approval changed",
  "report-payment": "Payment reported",
  "report-delivery": "Delivery reported",
  "delivery-issue": "Delivery issue reported",
  "request-install": "Installation date requested",
  "resolve-report": "Report answered",
  "space-saved": "Before and after photos saved",
  "space-removed": "Before and after photos removed",
};
export const activityLabel = (action: string) => {
  const words = action.replaceAll("-", " ");
  return ACTIVITY_LABELS[action] || words.charAt(0).toUpperCase() + words.slice(1);
};
/** How SBD answered a client's report. */
export const resolutionLabel = (resolution: string) => resolution === "declined" ? "Returned for correction" : resolution === "accepted" ? "Accepted" : resolution;
