export type OrganizationType = "company" | "operator";
export type MembershipRole = "admin" | "member";
export interface Organization {
  _id: string;
  type: OrganizationType;
  slug: string;
  name: string;
  active: boolean;
  version: number;
  createdAt: Date;
}
export interface Membership {
  fullName?: string;
  position?: string;
  phone?: string;
  _id: string;
  userId: string;
  organizationId: string;
  role: MembershipRole;
  /** Missing means organization-wide; an array limits access to these projects. */
  projectIds?: string[];
  active: boolean;
  email: string;
}
export type QuoteKind = "budget" | "final";
/**
 * Dates a project passed each point after the client approves. A date, or "yes" when the sheet only has a tick.
 * One still to come is a plan: see `reached`.
 */
export interface Milestones {
  contractSigned?: string;
  /** SBD released the project to be ordered. Until then nobody is told that SBD is ordering. */
  released?: string;
  /** Bill of lading final. Staff only. */
  bolFinal?: string;
  truckLoaded?: string;
}
export interface Scope {
  code: string;
  label: string;
  quote: string;
  approval: "Approved" | "Needs Approval";
  revision: number;
  documentId?: string;
  revisionConfirmed?: boolean;
  changesRequested?: boolean;
  /** What approving it means. "budget" leads to the presentation; anything else is final and leads to the contract. */
  kind?: QuoteKind;
}
export interface PortalDocument {
  id: string;
  name: string;
  url: string;
  category: string;
  historical: boolean;
  storageId?: string;
  contentHash?: string;
  sourceKey?: string;
  sourceItemId?: string;
  /** SharePoint's change marker for the copy that was saved, so an unchanged file is not downloaded again. */
  sourceETag?: string;
  /** When the SharePoint file was last changed, and its revision number from the name: orders a document's versions. */
  sourceModified?: string;
  sourceRev?: number;
  revision?: number;
  ingestedAt?: string;
  size?: number;
  contentType?: string;
  /** Hidden from clients by SBD staff. Applies to every version; staff still see and open it. */
  hidden?: boolean;
  /** A quote file SBD took off the list of quotes to send. Staff can put it back. */
  removed?: boolean;
  /** Staff chose not to send this quote file, rather than it being turned down for a shared folder. */
  skipped?: boolean;
  /** It was already hidden from clients when it was taken out of the project, so it stays hidden if it is brought back. */
  hiddenBefore?: boolean;
  /** Uploaded in the portal but not saved to the project's SharePoint folder yet. */
  sharepointPending?: boolean;
}
/** A photo saved in the portal: a compressed web copy and a small one for lists. The original stays where it came from. */
export interface PortalPhoto {
  id: string;
  storageId: string;
  thumbId: string;
  width: number;
  height: number;
  /** The original file's name. Staff only. */
  name: string;
  source: "sharepoint" | "upload";
  addedAt: string;
}
/** One area of a project with its before and after views. Clients see it once it has both. */
export interface PhotoSpace {
  id: string;
  name: string;
  before?: PortalPhoto;
  after?: PortalPhoto;
  /** Goes up on every save, so two people editing the same space can't overwrite each other. */
  version: number;
  updatedAt: string;
}
export interface ProjectRequest {
  quoteReferences?: string[];
  quoteReference?: string;
  /** Word for word from the sheet's Project Phase dropdown. */
  projectPhase?: string;
  /** Word for word from the sheet's Status column. Shown to staff and clients as the project's stage. */
  sheetStatus?: string;
  /** From the sheet's Notes column. Staff only: never sent to client accounts. */
  internalNotes?: string;
  /** From the sheet's Client Notes column. Written for the client, shown in the portal and emailed when it changes. */
  clientNotes?: string;
  contactName?: string;
  contactEmail?: string;
  progressEstimate?: number;
  /** Staff notes typed in the portal. Staff only: never sent to client accounts. */
  notes?: string;
  summary: string;
  receivedAt: string;
  type: "Remodel" | "Model" | "New Development" | "Finish Board" | "Sales Office" | "FFE Presentation" | "Other";
  stage: "New Request" | "Scoping" | "Quote in Progress" | "Quote Sent" | "Presentation" | "Awaiting Approval" | "Awaiting Deposit" | "Ordering" | "Procurement" | "Installation Planning" | "Installed" | "Closed";
  assignedTo: string;
  presentation: "Not started" | "Draft" | "In preparation" | "Draft in review" | "In review" | "Presented" | "Approved";
  quotedAmount?: number;
}
export interface Project {
  _id: string;
  sourceId: string;
  request?: ProjectRequest;
  companyId: string;
  operatorId: string;
  name: string;
  location: string;
  address: string;
  summary: string;
  scopes: Scope[];
  documents: PortalDocument[];
  spaces?: PhotoSpace[];
  paymentDetail?: string;
  orderDetail?: string;
  milestones?: Milestones;
  payment: "Awaiting Confirmation" | "Awaiting Payment" | "Paid";
  order: "Awaiting Confirmation" | "Ordered" | "Delivered";
  install: string | null;
  version: number;
  archived: boolean;
  operatorApproval: boolean;
  workflowTouched: boolean;
  updatedAt: Date;
  smartsheet?: SmartsheetLink;
  /** The project's SharePoint folder inside Comm - Remodels. Staff only. Files in it are brought in automatically. */
  filesFolder?: string;
  /** True when the portal found the folder itself; a folder set by a person or the sheet is never replaced. */
  filesFolderAuto?: boolean;
  /** Result of the last automatic check of that folder. Staff only. */
  filesSync?: { at: string; added: number; more: boolean; error: string; /** Files in a shared folder that look like this project's and that staff have not decided yet. */ waiting?: number; /** The folder is shared with other projects of the same client. */ shared?: boolean };
  /** When staff last approved or rejected files from a shared folder. Newer than `filesSync.at` means the folder is due a check. */
  filesDecidedAt?: string;
  /** Present while matched QuickBooks invoices decide the payment status: what they last set, and what was there before. */
  quickbooks?: { payment: string; before: Pick<Project, "payment" | "paymentDetail"> };
  /** What clients were last emailed about: see lib/portal/client-updates.ts. */
  clientNotified?: { v?: number; stage: string; phase: string; note: string; payment?: string; order?: string; install?: string; released?: string; truck?: string };
  /** Sheet rows for this project's quotes. Read-only reference, rebuilt on every sync. */
  sheetQuoteRows?: SheetQuoteRow[];
}
export interface SheetQuoteRow {
  status?: string;
  rowId: number;
  /** The row's number on the sheet at the last sync, and a link that opens it. Staff only. */
  rowNumber?: number;
  rowUrl?: string;
  quote: string;
  name: string;
  install?: string;
  projectPhase?: string;
  /** Every cell on the row. Includes internal notes and budgets, so staff only. */
  details: Record<string, string>;
}
/** Links a project to its Smartsheet row. `snapshot` holds the last agreed value of each mapped field. */
export interface SmartsheetLink {
  rowId: number;
  /** The row's number on the sheet at the last sync, and a link that opens it. Staff only. */
  rowNumber?: number;
  rowUrl?: string;
  snapshot: Record<string, string | number | boolean | null>;
  /** Every cell on the row, for staff reference. */
  details?: Record<string, string>;
  syncedAt: Date;
  lastError?: string;
}
export interface ImportProject extends Omit<
  Project,
  | "_id"
  | "version"
  | "updatedAt"
  | "smartsheet"
  | "filesFolder"
  | "filesFolderAuto"
  | "filesSync"
  | "filesDecidedAt"
  | "clientNotified"
  | "quickbooks"
  | "sheetQuoteRows"
  | "milestones"
  | "spaces"
  | "operatorApproval"
  | "workflowTouched"
  | "archived"
> {
  companyName: string;
  operatorName: string;
}
export interface Actor {
  portalAccess?: boolean;
  id: string;
  email: string;
  role?: string;
  memberships: Membership[];
}
export interface WorkflowEvent {
  _id: string;
  projectId: string;
  action: string;
  actorId: string;
  email: string;
  organizationId?: string;
  at: Date;
  note: string;
  before: unknown;
  after: unknown;
  quote?: string;
  revision?: number;
  document?: PortalDocument;
  requestId?: string;
  /** Whether a quote event was about a first budget or the final quote. Missing on events from before the two were told apart. */
  kind?: QuoteKind;
  resolution?: "accepted" | "declined";
  resolvedBy?: string;
}
