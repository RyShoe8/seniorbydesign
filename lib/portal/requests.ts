import type { Project, SheetQuoteRow } from "./types";
// SBD's prototype defines these phases independently of approval/payment status.
export const requestStages = ["New Request", "Scoping", "Quote in Progress", "Quote Sent", "Presentation", "Awaiting Approval", "Awaiting Deposit", "Ordering", "Procurement", "Installation Planning", "Installed", "Closed"] as const;
export const requestTypes = ["Remodel", "Model", "New Development", "Finish Board", "Sales Office", "FFE Presentation", "Other"] as const;
/** The sheet's Project Phase dropdown, word for word. */
export const projectPhases = ["1. Site Visit & Planning", "2. Concept Design", "3. Schematic Design", "4. Design Dev", "5. Contract Doc", "6. In Pricing", "7. Const Admin", "8. Procurement", "9. Project Closeout", "10. Completed"] as const;
export const presentationStages = ["Not started", "Draft", "In preparation", "Draft in review", "In review", "Presented", "Approved"] as const;
export function quoteReady(project: { documents: { id: string; category: string; historical: boolean }[] }, scope: Project["scopes"][number]) {
  return Boolean(scope.revisionConfirmed && scope.documentId && project.documents.some(d => d.id === scope.documentId && d.category === "Quotes" && !d.historical));
}
export function requestStage(project: Pick<Project, "scopes" | "request"> & { documents: { id: string; category: string; historical: boolean }[] }) {
  const scopes = project.request?.quoteReferences ? project.scopes.filter(s => project.request!.quoteReferences!.includes(s.quote)) : project.scopes;
  if (scopes.some(s => s.changesRequested)) return "Changes Requested";
  if (scopes.length && scopes.every(s => s.approval === "Approved")) return "Approved";
  if (scopes.some(s => s.approval !== "Approved" && quoteReady(project, s))) return "Awaiting Approval";
  return project.request?.stage || (scopes.length ? "Quote in Progress" : "New Request");
}

export type WorkflowProject = Pick<Project, "scopes" | "request" | "payment" | "paymentDetail" | "order" | "install"> & { documents: { id: string; category: string; historical: boolean }[] };
export function currentScopes(project: Pick<Project, "scopes" | "request">) {
  const references = project.request?.quoteReferences;
  return references ? project.scopes.filter(scope => references.includes(scope.quote)) : project.scopes;
}
/** The sheet's shorthand spelled out. Anything not listed only loses its number and gets even spacing. */
const SHEET_WORDS: Record<string, string> = {
  "ntq need to quote": "Need to quote", "quoted pend approval": "Quoted / Pending approval", "invoiced np": "Invoiced / Not paid",
  "ord paid": "Ordered / Paid", rush: "Rush", "prep for install": "Preparing for install", "ffe pres": "FF&E presentation",
  "design dev": "Design development", "contract doc": "Contract documents", "const admin": "Construction administration",
};
/**
 * A Status or Project Phase from the sheet as people read it: "4. Quoted/ Pend Approval" is shown as
 * "Quoted / Pending approval". For display only. The stored text drives the sheet's automations and the
 * portal's stage and payment, so it must stay as the sheet has it.
 */
export function sheetText(value = "") {
  const text = value.trim().replace(/^\d+\s*\.\s*/, "");
  return SHEET_WORDS[text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()] || text.replace(/\s*\/\s*/g, " / ");
}
/** The sheet's Status exactly as written, or the stage set in the portal for a project with no sheet row. */
export function recordedStage(project: Pick<Project, "request">) {
  return project.request?.sheetStatus?.trim() || project.request?.stage || "";
}
/** The stage people read. On a project linked to Smartsheet it says what the sheet's Status says. */
export function stageLabel(project: Pick<Project, "request">) {
  return sheetText(recordedStage(project));
}
export function projectPhase(project: Pick<Project, "request">) {
  return stageLabel(project) || "Not recorded";
}
export function projectWorkflow(project: WorkflowProject) {
  const phase = project.request?.stage;
  const current = phase ? requestStages.indexOf(phase) : -1;
  const steps = [
    { label: "Request & scope", id: "quotes", from: 0, to: 1 },
    { label: "Quote & design", id: "quotes", from: 2, to: 4 },
    { label: "Client approval", id: "approvals", from: 5, to: 5 },
    { label: "Payment", id: "payment", from: 6, to: 6 },
    { label: "Ordering & delivery", id: "orders", from: 7, to: 8 },
    { label: "Installation & completion", id: "orders", from: 9, to: 11 },
  ];
  return steps.map(step => ({
    id: step.id, label: step.label,
    state: current < 0 ? "pending" : current > step.to ? "done" : current >= step.from ? "current" : "pending",
    detail: current >= step.from && current <= step.to ? `Current stage: ${phase}` : current > step.to ? "Earlier stage" : "Upcoming",
  }));
}

export const paymentStages = ["Not invoiced", "Deposit requested", "Deposit received", "Partially paid", "Paid", "Overdue"] as const;
export const orderStages = ["Not ordered", "Awaiting deposit", "POs placed", "Vendor acknowledgments", "In production", "In transit", "Partially received", "Received", "Installed"] as const;
export function paymentLabel(project: Pick<Project, "payment" | "paymentDetail">) { return project.paymentDetail || project.payment; }
export function orderLabel(project: Pick<Project, "order" | "orderDetail">) { return project.orderDetail || project.order; }
export function normalizedPayment(value: string): Project["payment"] {
  return value === "Paid" ? "Paid" : ["Deposit requested", "Deposit received", "Partially paid", "Overdue"].includes(value) ? "Awaiting Payment" : "Awaiting Confirmation";
}
export function normalizedOrder(value: string): Project["order"] {
  return ["Received", "Installed"].includes(value) ? "Delivered" : ["POs placed", "Vendor acknowledgments", "In production", "In transit", "Partially received"].includes(value) ? "Ordered" : "Awaiting Confirmation";
}

// Display guidance explains stored statuses without inferring an unrecorded phase.
export function nextProjectStep(project: WorkflowProject) {
  const scopes = currentScopes(project);
  if (scopes.some(s => s.changesRequested)) return { label: "SBD to revise the quote", section: "approvals" };
  if (scopes.some(s => s.approval !== "Approved" && quoteReady(project, s))) return { label: "Account administrator to review the quote", section: "approvals" };
  if (scopes.some(s => s.approval !== "Approved")) return { label: "SBD to confirm the quote document for review", section: "quotes" };
  if (!project.request?.stage) return { label: "SBD to confirm the project stage", section: "overview" };
  const phase = project.request.stage;
  if (["New Request", "Scoping", "Quote in Progress"].includes(phase)) return { label: "SBD to prepare the scope and quote", section: "quotes" };
  if (["Quote Sent", "Awaiting Approval"].includes(phase)) return { label: "Review quote and approval details", section: "approvals" };
  if (phase === "Presentation") return { label: "Review the design presentation", section: "presentation" };
  if (phase === "Awaiting Deposit") return { label: "Review deposit and payment details", section: "payment" };
  if (["Ordering", "Procurement", "Installation Planning"].includes(phase)) return { label: "Check order progress and installation timing", section: "orders" };
  return { label: "Review project completion and activity", section: "activity" };
}
export type WaitingOn = "sbd" | "client" | "none";
const CLIENT_PHASES = ["Quote Sent", "Presentation", "Awaiting Approval", "Awaiting Deposit"];
/** Who holds the next move, in the words each audience needs. */
export function projectAction(project: WorkflowProject, staff: boolean): { owner: WaitingOn; label: string; cta: string; section: string } {
  const scopes = currentScopes(project);
  const phase = project.request?.stage;
  const says = (owner: WaitingOn, section: string, forStaff: string, forClient: string, cta: string) =>
    ({ owner, section, cta, label: staff ? forStaff : forClient });
  if (scopes.some(s => s.changesRequested)) return says("sbd", "approvals", "Revise the quote: the client asked for changes", "SBD is revising the quote you commented on", staff ? "Revise quote" : "See quote");
  if (scopes.some(s => s.approval !== "Approved" && quoteReady(project, s))) return says("client", "approvals", "Waiting for the client to approve the quote", "Please review and approve your quote", staff ? "See quote" : "Review quote");
  if (scopes.some(s => s.approval !== "Approved")) return says("sbd", "quotes", "Send the quote file so the client can approve it", "SBD is finalizing your quote", staff ? "Send quote" : "See quote");
  if (!phase) return says("sbd", "overview", "Set the project's stage", "SBD is reviewing this project", "Open project");
  if (["Installed", "Closed"].includes(phase)) return says("none", "activity", "Complete. Nothing is needed", "Complete. Nothing is needed from you", "See history");
  // The client has decided, but the recorded stage has not caught up yet.
  if (scopes.length && ["Scoping", "Quote in Progress", "Quote Sent", "Awaiting Approval"].includes(phase))
    return says("sbd", "quotes", "Quote approved. Move the project to its next stage", "Quote approved. SBD will be in touch about next steps", "See quote");
  if (CLIENT_PHASES.includes(phase)) {
    if (phase === "Awaiting Deposit" && ["Paid", "Deposit received"].includes(paymentLabel(project))) return says("sbd", "orders", "Payment received: start ordering", "SBD has your payment and is preparing your order", staff ? "Update order" : "See progress");
    if (phase === "Awaiting Deposit") return says("client", "payment", "Waiting for the client's deposit", "Your deposit is the next step", "See payment");
    if (phase === "Presentation") return says("client", "presentation", "Waiting for the client to review the presentation", "Please review your design presentation", staff ? "See presentation" : "Review presentation");
    // The sheet can say a quote is out before anything has been sent here, so there is nothing for the client to open yet.
    return says("sbd", "quotes", "Send the quote so the client can approve it", "SBD is preparing your quote", staff ? "Send quote" : "See request");
  }
  if (["New Request", "Scoping", "Quote in Progress"].includes(phase)) return says("sbd", "quotes", "Prepare the scope and quote", "SBD is preparing your quote", staff ? "Work on quote" : "See request");
  return says("sbd", "orders", phase === "Installation Planning" ? "Schedule the installation" : "Keep orders moving and confirm the install date", phase === "Installation Planning" ? "SBD is planning your installation" : "SBD is ordering your furnishings", staff ? "Update order" : "See progress");
}

/** The six stages of a project, used everywhere a project's progress is shown or filtered. */
export const pipelineGroups = [
  { id: "request", label: "Request", stages: ["New Request", "Scoping"] },
  { id: "quote", label: "Quote & design", stages: ["Quote in Progress", "Quote Sent", "Presentation"] },
  { id: "approval", label: "Approval", stages: ["Awaiting Approval"] },
  { id: "payment", label: "Deposit", stages: ["Awaiting Deposit"] },
  { id: "orders", label: "Ordering", stages: ["Ordering", "Procurement"] },
  { id: "install", label: "Install", stages: ["Installation Planning", "Installed", "Closed"] },
] as const;
export function pipelineGroupIndex(project: Pick<Project, "request">) {
  const stage = project.request?.stage;
  return stage ? pipelineGroups.findIndex(group => (group.stages as readonly string[]).includes(stage)) : -1;
}
/** What a client may see of a quote's sheet row. Details hold internal notes and budgets. */
export function clientQuoteRow({ quote, name, install, projectPhase, status }: SheetQuoteRow) {
  return { quote, name, install, projectPhase, ...(status ? { status } : {}) };
}
/** The project's own install date, or the soonest one from its quote rows. */
export function projectInstall(project: Pick<Project, "install"> & { sheetQuoteRows?: { install?: string }[] }) {
  if (project.install) return project.install;
  return (project.sheetQuoteRows || []).map((row) => row.install).filter((date): date is string => Boolean(date)).sort()[0] || null;
}
/** A current quote is ready and waiting for the client's decision. */
export function needsDecision(project: WorkflowProject) {
  return currentScopes(project).some((scope) => scope.approval !== "Approved" && !scope.changesRequested && quoteReady(project, scope));
}
/** The client asked for changes, so SBD owes a revised quote. */
export function needsRevision(project: Pick<Project, "scopes" | "request">) {
  return currentScopes(project).some((scope) => scope.changesRequested);
}
export function orderStatusText(project: Pick<Project, "order" | "orderDetail">) {
  return orderLabel(project) === "Awaiting Confirmation" ? "Order confirmation pending" : orderLabel(project);
}
export function paymentStatusText(project: Pick<Project, "payment" | "paymentDetail">) {
  return paymentLabel(project) === "Awaiting Confirmation" ? "Payment status to be confirmed" : paymentLabel(project);
}
