import type { Milestones, Project, ProjectRequest } from "./types";
import { dateOnly, enumValue, PortalError, text } from "./policy";
import { requestStages, requestTypes, presentationStages, paymentStages, orderStages, normalizedPayment, normalizedOrder, projectPhases, finallyApproved, missingBeforeRelease, releasedToOrder, sbdToday } from "./requests";

export function requestFields(data: Record<string, unknown>, prior?: ProjectRequest): ProjectRequest {
  const receivedAt = dateOnly(data.receivedAt);
  if (!receivedAt) throw new PortalError("Enter the request date");
  const contactEmail = text(data.contactEmail ?? prior?.contactEmail ?? "", "Contact email", 320, true);
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw new PortalError("Enter a valid contact email");
  const progressEstimate = Number(data.progressEstimate ?? prior?.progressEstimate ?? 0);
  if (!Number.isFinite(progressEstimate) || progressEstimate < 0 || progressEstimate > 100) throw new PortalError("Progress estimate must be between 0 and 100");
  const request: ProjectRequest = {
    ...prior,
    summary: text(data.requestSummary ?? data.summary, "Request / scope", 2000), receivedAt,
    type: enumValue(data.type, requestTypes, "Project type"),
    stage: enumValue(data.stage, requestStages, "Current stage"),
    presentation: enumValue(data.presentation, presentationStages, "Presentation"),
    assignedTo: text(data.assignedTo, "SBD owner", 200, true),
    quoteReference: text(data.quoteReference ?? prior?.quoteReference ?? "", "Quote reference", 100, true),
    contactName: text(data.contactName ?? prior?.contactName ?? "", "Client contact", 200, true), contactEmail, progressEstimate,
    notes: text(data.notes ?? prior?.notes ?? "", "Notes", 2000, true),
    clientNotes: text(data.clientNotes ?? prior?.clientNotes ?? "", "Client notes", 4000, true),
  };
  if (data.quotedAmount !== undefined) {
    if (data.quotedAmount === "") delete request.quotedAmount;
    else {
      const quotedAmount = Number(data.quotedAmount);
      if (!Number.isFinite(quotedAmount) || quotedAmount < 0 || quotedAmount > 1e10) throw new PortalError("Enter a valid quoted amount");
      request.quotedAmount = quotedAmount;
    }
  }
  return request;
}
/** History entries about the warehouse, which clients don't see. */
export const STAFF_UPDATE = "warehouse-updated";
/** The points staff record by hand, and how the history words them. */
export const MILESTONES: Record<keyof Milestones, string> = {
  contractSigned: "Contract signed", released: "Released to order", bolFinal: "Bill of lading final", truckLoaded: "Truck loaded",
};
export const isMilestone = (field: unknown): field is keyof Milestones => typeof field === "string" && Object.hasOwn(MILESTONES, field);
const longDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
function setMilestone(project: Project, key: keyof Milestones, value: unknown) {
  const label = MILESTONES[key];
  let date: string | null;
  try { date = dateOnly(value); } catch { throw new PortalError(`${label}: enter a valid date`); }
  // Only the bill of lading is planned ahead. The others say something has happened, and clients are told.
  if (date && key !== "bolFinal" && date > sbdToday()) throw new PortalError(`${label}: that date hasn't come yet`);
  const missing = key === "released" && date ? missingBeforeRelease(project) : [];
  project.milestones = { ...project.milestones };
  if (date) project.milestones[key] = date; else delete project.milestones[key];
  project.workflowTouched = true;
  if (!date) return key === "released" ? "Release to order undone" : `${label}: date removed`;
  return `${label} on ${longDate(date)}${missing.length ? `, before ${new Intl.ListFormat("en").format(missing)}` : ""}`;
}
/** Nothing is ordered before the final approval and SBD's release. Administrators can correct a record. */
export function checkCanOrder(project: Project) {
  if (!finallyApproved(project)) throw new PortalError("The client's final approval is needed before recording orders");
  if (!releasedToOrder(project)) throw new PortalError("Release this project to order first, under Order & payment");
}
/** One-field edits from the project tracker, validated the same way as the full form. */
export function quickUpdate(project: Project, field: unknown, value: unknown, admin: boolean): string {
  if (field === "stage") {
    if (!project.request) {
      project.request = { summary: project.summary || project.name, receivedAt: new Date().toISOString().slice(0, 10), type: "Remodel", stage: "New Request", assignedTo: "", presentation: "Not started", quoteReferences: project.scopes.map(scope => scope.quote) };
    }
    project.request.stage = enumValue(value, requestStages, "Current stage");
    project.workflowTouched = true;
    return `Stage changed to ${project.request.stage}`;
  }
  if (isMilestone(field)) return setMilestone(project, field, value);
  if (field === "phase") {
    if (!project.request) throw new PortalError("Set the project's stage first");
    project.request.projectPhase = enumValue(value, projectPhases, "Project phase");
    return `Project phase changed to ${project.request.projectPhase}`;
  }
  if (field === "order") {
    operationalFields({ orderDetail: value }, project, admin);
    return `Order changed to ${project.orderDetail}`;
  }
  if (field === "payment") {
    operationalFields({ paymentDetail: value }, project, admin);
    return `Payment changed to ${project.paymentDetail}`;
  }
  if (field === "install") {
    project.install = dateOnly(value);
    return project.install ? `Install date set to ${project.install}` : "Install date cleared";
  }
  throw new PortalError("Unknown field");
}
export function operationalFields(data: Record<string, unknown>, project: Project, admin: boolean) {
  if (data.paymentDetail !== undefined) {
    const detail = enumValue(data.paymentDetail, [...paymentStages, "Awaiting Confirmation", "Awaiting Payment"], "Payment");
    project.payment = detail === "Awaiting Payment" ? detail : normalizedPayment(detail);
    project.paymentDetail = detail;
  }
  if (data.orderDetail !== undefined) {
    const detail = enumValue(data.orderDetail, [...orderStages, "Awaiting Confirmation", "Ordered", "Delivered"], "Order");
    const order = detail === "Ordered" || detail === "Delivered" ? detail : normalizedOrder(detail);
    if (!admin && order !== "Awaiting Confirmation" && detail !== (project.orderDetail || project.order)) checkCanOrder(project);
    if (!admin && order === "Delivered" && project.order !== "Ordered" && project.order !== "Delivered") throw new PortalError("Record the order before confirming delivery");
    project.order = order; project.orderDetail = detail;
  }
  if (data.install !== undefined) project.install = dateOnly(data.install);
}
