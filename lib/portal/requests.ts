import type { Milestones, Project, SheetQuoteRow } from "./types";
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

export type WorkflowProject = Pick<Project, "scopes" | "request" | "payment" | "paymentDetail" | "order" | "install" | "milestones"> & { documents: { id: string; category: string; historical: boolean }[] };
export function currentScopes(project: Pick<Project, "scopes" | "request">) {
  const references = project.request?.quoteReferences;
  return references ? project.scopes.filter(scope => references.includes(scope.quote)) : project.scopes;
}
/** The current quotes that still matter: a first budget steps aside once a final quote covers the same part of the project. */
export function decidingScopes(project: Pick<Project, "scopes" | "request">) {
  const scopes = currentScopes(project), finals = scopes.filter(scope => scope.kind === "final");
  return scopes.filter(scope => scope.kind !== "budget" || !finals.some(final => final.code === scope.code || final.code === "ALL" || scope.code === "ALL"));
}
/** The sheet's shorthand spelled out. Anything not listed only loses its number and gets even spacing. */
const SHEET_WORDS: Record<string, string> = {
  "ntq need to quote": "Need to quote", "quoted pend approval": "Quoted / Pending approval", "invoiced np": "Invoiced / Not paid",
  "ord paid": "Ordered / Paid", rush: "Rush", "prep for install": "Preparing for install", "ffe pres": "FF&E presentation",
  "awaiting deposit": "Contract & deposit",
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
type Staged = Pick<Project, "request"> & Partial<Pick<Project, "scopes" | "order" | "milestones">>;
/** The stage people read. On a project linked to Smartsheet it says what the sheet's Status says. */
export function stageLabel(project: Staged) {
  return sheetText(project.request?.sheetStatus?.trim() || projectStage({ scopes: [], order: "Awaiting Confirmation", ...project }) || "");
}
export function projectPhase(project: Staged) {
  return stageLabel(project) || "Not recorded";
}
/** Today's date where SBD works. */
export const sbdToday = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
/** The point has been passed. A date still to come is only planned. */
export function reached(project: Pick<Project, "milestones">, key: keyof Milestones) {
  const value = project.milestones?.[key];
  return Boolean(value) && (value === "yes" || value! <= sbdToday());
}
/** Every current quote has the client's final approval, not only their approval of a first budget. */
export function finallyApproved(project: Pick<Project, "scopes" | "request">) {
  const scopes = decidingScopes(project);
  return scopes.length > 0 && scopes.every(s => s.approval === "Approved" && !s.changesRequested && s.kind !== "budget");
}
type Stage = NonNullable<Project["request"]>["stage"];
const before = (stage: Stage, other: Stage) => requestStages.indexOf(stage) < requestStages.indexOf(other);
/**
 * Where a project really is: the recorded stage, moved on by what the portal knows has happened since.
 * The sheet's Status often lags behind an approval, a release to order or a loaded truck.
 */
export function projectStage(project: Pick<WorkflowProject, "scopes" | "request" | "order" | "milestones">): Stage | undefined {
  let stage = project.request?.stage;
  if (!stage) return undefined;
  const scopes = decidingScopes(project);
  if (scopes.length && !before("Awaiting Approval", stage)) {
    if (finallyApproved(project)) {
      // An approval from before budgets were told apart doesn't say the presentation is over.
      if (stage !== "New Request" && (stage !== "Presentation" || scopes.every(s => s.kind === "final"))) stage = "Awaiting Deposit";
    } else if (scopes.every(s => s.kind === "budget")) {
      stage = scopes.every(s => s.approval === "Approved") ? "Presentation" : "Quote Sent";
    } else if (scopes.some(s => s.kind === "final")) stage = "Awaiting Approval";
  }
  const ordering = reached(project, "released") || (stage === "Awaiting Deposit" && project.order !== "Awaiting Confirmation");
  if (ordering && before(stage, "Ordering")) stage = "Ordering";
  if (reached(project, "truckLoaded") && before(stage, "Installation Planning")) stage = "Installation Planning";
  return stage;
}
/** SBD has released the project to order, here or by moving its Status on to ordering. */
export function releasedToOrder(project: Parameters<typeof projectStage>[0]) {
  const stage = projectStage(project);
  return reached(project, "released") || project.order !== "Awaiting Confirmation" || Boolean(stage && !before(stage, "Ordering"));
}
/** Money has come in, whether a deposit or the full amount. */
export const paymentReceived = (project: Pick<Project, "payment" | "paymentDetail">) => ["Paid", "Deposit received", "Partially paid"].includes(paymentLabel(project));
/** What SBD normally has before releasing a project to order, and this one doesn't. */
export function missingBeforeRelease(project: WorkflowProject) {
  return [
    ...(currentScopes(project).length && !finallyApproved(project) ? ["the client's final approval"] : []),
    ...(reached(project, "contractSigned") ? [] : ["the signed contract"]),
    ...(paymentReceived(project) ? [] : ["the deposit"]),
  ];
}
export function projectWorkflow(project: WorkflowProject) {
  const current = pipelineGroupIndex(project), stage = projectStage(project);
  const finished = stage === "Installed" || stage === "Closed";
  return pipelineGroups.map((group, index) => ({
    id: group.id, label: group.label,
    state: current < 0 || index > current ? "pending" : index < current || finished ? "done" : "current",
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

/** What a client can tell SBD from the portal. Each one stays open until staff reply. */
export const clientReports = ["report-payment", "report-delivery", "delivery-issue", "request-install"];

export type WaitingOn = "sbd" | "client" | "none";
/** Who holds the next move, in the words each audience needs. */
export function projectAction(project: WorkflowProject, staff: boolean): { owner: WaitingOn; label: string; cta: string; section: string } {
  const scopes = decidingScopes(project);
  const stage = projectStage(project);
  const says = (owner: WaitingOn, section: string, forStaff: string, forClient: string, cta: string) =>
    ({ owner, section, cta, label: staff ? forStaff : forClient });
  const revising = scopes.find(s => s.changesRequested);
  if (revising) { const what = quoteWord(revising); return says("sbd", "approvals", `Revise the ${what}: the client asked for changes`, `SBD is revising the ${what} you commented on`, staff ? `Revise ${what}` : `See ${what}`); }
  const waiting = scopes.find(s => s.approval !== "Approved" && quoteReady(project, s));
  if (waiting) { const what = quoteWord(waiting); return says("client", "approvals", `Waiting for the client to approve the ${what}`, `Please review and approve your ${what}`, staff ? `See ${what}` : `Review ${what}`); }
  if (scopes.some(s => s.approval !== "Approved")) return says("sbd", "quotes", "Send the quote file so the client can approve it", "SBD is finalizing your quote", staff ? "Send quote" : "See quote");
  if (!stage) return says("sbd", "overview", "Set the project's stage", "SBD is reviewing this project", "Open project");
  switch (stage) {
    case "Installed": case "Closed":
      return says("none", "activity", "Complete. Nothing is needed", "Complete. Nothing is needed from you", "See history");
    case "New Request": case "Scoping": case "Quote in Progress":
      return says("sbd", "quotes", "Prepare the scope and quote", "SBD is preparing your quote", staff ? "Work on quote" : "See request");
    case "Quote Sent": case "Awaiting Approval":
      // The sheet can say a quote is out before anything has been sent here, so there is nothing for the client to open yet.
      return says("sbd", "quotes", "Send the quote so the client can approve it", "SBD is preparing your quote", staff ? "Send quote" : "See request");
    case "Presentation":
      if (scopes.length && scopes.every(s => s.kind === "budget"))
        return presented(project)
          ? says("sbd", "quotes", "Presentation given. Send the final quote", "SBD is preparing your final quote", staff ? "Send final quote" : "See budget")
          : says("sbd", "presentation", "Budget approved. Prepare the presentation", "Budget approved. SBD is preparing your presentation", staff ? "Open presentation" : "See files");
      return says("client", "presentation", "Waiting for the client to review the presentation", "Please review your design presentation", staff ? "See presentation" : "Review presentation");
    case "Awaiting Deposit": {
      const signed = reached(project, "contractSigned"), cta = staff ? "Contract & deposit" : "See progress";
      if (paymentReceived(project)) return says("sbd", "orders", signed ? "Contract and payment are in. Release to order" : "Payment received. Record the signed contract, then release to order", "SBD has your payment and is preparing your order", staff ? "Release to order" : "See progress");
      if (project.payment === "Awaiting Payment") return signed
        ? says("client", "orders", "Waiting for the client's deposit", "Your deposit is the next step", staff ? cta : "See payment")
        : says("client", "orders", "Waiting for the signed contract and deposit", "Your signed contract and deposit are the next step", cta);
      return says("sbd", "orders", signed ? "Contract signed. Send the deposit invoice" : "Approved. Send the contract and deposit invoice", signed ? "SBD is preparing your deposit invoice" : "Quote approved. SBD is preparing your contract and deposit invoice", cta);
    }
    case "Installation Planning":
      return reached(project, "truckLoaded")
        ? says("sbd", "orders", "Truck loaded. Confirm the install date", "Your furnishings are on their way", staff ? "Update order" : "See progress")
        : says("sbd", "orders", "Schedule the installation", "SBD is planning your installation", staff ? "Update order" : "See progress");
    default:
      return says("sbd", "orders", reached(project, "bolFinal") ? "Bill of lading is final. Load the truck" : "Keep orders moving and confirm the install date", "SBD is ordering your furnishings", staff ? "Update order" : "See progress");
  }
}
const presented = (project: Pick<Project, "request">) => ["Presented", "Approved"].includes(project.request?.presentation || "");
/** A first budget is approved on its own, before the presentation; the final quote is approved after it. */
export const quoteWord = (scope: { kind?: string }) => scope.kind === "budget" ? "budget" : scope.kind === "final" ? "final quote" : "quote";

/** The steps of a project, used everywhere its progress is shown or filtered. They follow SBD's own order of work. */
export const pipelineGroups = [
  { id: "request", label: "Request", stages: ["New Request", "Scoping"] },
  { id: "quote", label: "Budget", stages: ["Quote in Progress", "Quote Sent"] },
  { id: "presentation", label: "Presentation", stages: ["Presentation"] },
  { id: "approval", label: "Final approval", stages: ["Awaiting Approval"] },
  { id: "payment", label: "Contract & deposit", stages: ["Awaiting Deposit"] },
  { id: "orders", label: "Ordering", stages: ["Ordering", "Procurement"] },
  { id: "install", label: "Delivery & install", stages: ["Installation Planning", "Installed", "Closed"] },
] as const;
export function pipelineGroupIndex(project: Parameters<typeof projectStage>[0]) {
  const stage = projectStage(project);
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
  return decidingScopes(project).some((scope) => scope.approval !== "Approved" && !scope.changesRequested && quoteReady(project, scope));
}
/** The client asked for changes, so SBD owes a revised quote. */
export function needsRevision(project: Pick<Project, "scopes" | "request">) {
  return decidingScopes(project).some((scope) => scope.changesRequested);
}
/** Until staff record an order status, the release and the truck say how far it is. */
export function orderStatusText(project: Pick<Project, "order" | "orderDetail" | "milestones">) {
  if (project.order === "Awaiting Confirmation" && reached(project, "truckLoaded")) return "On its way";
  if (project.order === "Awaiting Confirmation" && reached(project, "released")) return "Released to order";
  return orderLabel(project) === "Awaiting Confirmation" ? "Order confirmation pending" : orderLabel(project);
}
export function paymentStatusText(project: Pick<Project, "payment" | "paymentDetail">) {
  return paymentLabel(project) === "Awaiting Confirmation" ? "Payment status to be confirmed" : paymentLabel(project);
}
