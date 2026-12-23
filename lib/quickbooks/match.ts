import { sameOwner, words } from "../sharepoint/match";
import type { Project } from "../portal/types";
import type { QboCustomer, QboInvoice } from "./client";

/**
 * Decides which project an invoice belongs to and what its status means for the project.
 * Everything here is plain data in, plain data out. Nothing is guessed: an invoice links by itself
 * only when both the client and the community point to exactly one project.
 */

// ---- Which parts of an invoice are read for names ---------------------------
/**
 * To change where names are looked for, add or remove a line here. Each returns the text on an
 * invoice that may name the client, operator or community.
 */
export const NAME_SOURCES: { label: string; read: (invoice: QboInvoice, customers: QboCustomer[]) => (string | undefined)[] }[] = [
  // The customer, its parents ("ReNew REIT:The Phoenix") and its company name.
  { label: "Customer", read: (invoice, customers) => [invoice.CustomerRef?.name, ...customers.flatMap((customer) => [...(customer.FullyQualifiedName || "").split(":"), customer.DisplayName, customer.CompanyName])] },
  { label: "Project", read: (invoice) => [invoice.ProjectRef?.name] },
  { label: "Billing address", read: (invoice) => addressNames(invoice.BillAddr) },
  { label: "Shipping address", read: (invoice) => addressNames(invoice.ShipAddr) },
  { label: "Message on invoice", read: (invoice) => [invoice.CustomerMemo?.value] },
  { label: "Private note", read: (invoice) => [invoice.PrivateNote] },
  { label: "Custom fields", read: (invoice) => (invoice.CustomField || []).map((field) => field.StringValue) },
  { label: "Line descriptions", read: (invoice) => (invoice.Line || []).map((line) => line.Description) },
];
/** Address lines hold names ("The Phoenix, c/o ReNew REIT"). Cities are left out: many communities share one. */
function addressNames(address?: Record<string, unknown>) {
  return ["Line1", "Line2", "Line3", "Line4", "Line5"].map((line) => address?.[line]).filter((line): line is string => typeof line === "string");
}
export function invoiceNames(invoice: QboInvoice, customers: Map<string, QboCustomer>) {
  const related: QboCustomer[] = [];
  for (const start of [invoice.CustomerRef?.value, invoice.ProjectRef?.value]) {
    let next = start;
    while (next && related.length < 12) {
      const customer = customers.get(next);
      if (!customer || related.includes(customer)) break;
      related.push(customer);
      next = customer.ParentRef?.value;
    }
  }
  return [...new Set(NAME_SOURCES.flatMap((source) => source.read(invoice, related)).map((text) => text?.trim()).filter((text): text is string => Boolean(text)))];
}

// ---- Matching ---------------------------------------------------------------
export type MatchProject = Pick<Project, "_id" | "name"> & { owners: string[] };
export interface MatchResult {
  /** Set only when there is one clear answer. */
  projectId?: string;
  /** Projects a person should look at first. */
  candidates: string[];
  /** The invoice names a client that is in the portal, even if the community is unclear. */
  clientKnown: boolean;
}
const GENERIC = new Set(["senior", "living", "healthcare", "health", "care", "group", "management", "communities", "community", "properties", "development", "ministries", "company", "corporation", "corp", "partners", "holdings"]);
const squash = (text: string) => text.toLowerCase().replace(/^\s*\d+\s*-\s*/, "").replace(/\b(llc|inc|lp|corp)\b\.?/g, "").replace(/[^a-z0-9]/g, "");

/** Stricter than the folder match: every telling word of the client's name, its exact name, or its initials. */
export function namesOwner(names: string[], owner: string) {
  const target = squash(owner);
  if (!target) return false;
  if (names.some((name) => squash(name) === target)) return true;
  const telling = words(owner.replace(/^\s*\d+\s*-\s*/, "")).filter((word) => word.length >= 3 && !GENERIC.has(word));
  const seen = new Set(names.flatMap(words));
  if (telling.length && telling.every((word) => seen.has(word))) return true;
  const initials = owner.replace(/^\s*\d+\s*-\s*/, "").split(/[^A-Za-z0-9]+/).filter((word) => word && !/^(llc|inc|lp|of|and|the)$/i.test(word)).map((word) => word[0].toUpperCase()).join("");
  return initials.length >= 3 && names.some((name) => new RegExp(`\\b${initials}\\b`).test(name));
}
/** The words that tell one community from another, without the client's own name in them. */
function communityWords(project: MatchProject) {
  const owner = new Set(project.owners.flatMap((name) => words(name)));
  return [...new Set(words(project.name))].filter((word) => !owner.has(word) && !project.owners.some((name) => sameOwner(word, name)));
}
export function matchInvoice(names: string[], projects: MatchProject[]): MatchResult {
  const seen = new Set(names.flatMap(words));
  const known = projects.filter((project) => project.owners.some((owner) => namesOwner(names, owner))).map((project) => ({ project, own: communityWords(project) }));
  const hits = known.filter(({ own }) => (own.length >= 2 || (own.length === 1 && own[0].length >= 5)) && own.every((word) => seen.has(word)));
  // "The Phoenix" on an invoice may be short for "The Phoenix at Lake Lanier", so a longer name for the same client counts too.
  const rivals = known.filter(({ own }) => hits.some((hit) => hit.own.every((word) => own.includes(word))));
  const candidates = [...new Set([...hits, ...rivals].map(({ project }) => project._id))];
  // Nothing fits fully: suggest this client's projects that share at least one telling word.
  const near = known.filter(({ own }) => own.some((word) => word.length >= 4 && seen.has(word))).map(({ project }) => project._id);
  return { ...(candidates.length === 1 ? { projectId: candidates[0] } : {}), candidates: candidates.length ? candidates : near, clientKnown: known.length > 0 };
}

// ---- Status -----------------------------------------------------------------
export type InvoiceState = "void" | "draft" | "sent" | "partial" | "overdue" | "paid";
export interface InvoiceFacts { total: number; balance: number; due?: string; sent: boolean }
/** `today` is YYYY-MM-DD. An invoice due today is not late yet. */
export function invoiceState({ total, balance, due, sent }: InvoiceFacts, today: string): InvoiceState {
  // QuickBooks keeps a voided invoice and sets its amounts to zero.
  if (total <= 0) return "void";
  if (balance <= 0) return "paid";
  // Money received means the client has the invoice, however it reached them.
  if (!sent && balance >= total) return "draft";
  if (due && due < today) return "overdue";
  return balance < total ? "partial" : "sent";
}
const NOT_A_DEPOSIT = /\b(less|minus|credit|balance|final)\b|\bdeposit\s+(applied|received|paid)\b/i;
/** Payment terms on an invoice for the full amount, such as "A 50% deposit is required to begin". */
const DEPOSIT_TERMS = /\b(requir\w*|refundable|terms|before|prior|upon|begin|start|due)\b/i;
const asksForDeposit = (text: string) => /\bdeposit\b/i.test(text) && !NOT_A_DEPOSIT.test(text);
/** An invoice asking only for a deposit, as opposed to one for the full amount that mentions a deposit or takes one off. */
export function isDeposit(invoice: QboInvoice) {
  // QuickBooks adds a subtotal line of its own, which says nothing about what is charged.
  const lines = (invoice.Line || []).filter((line) => line.DetailType !== "SubTotalLineDetail");
  if (lines.some((line) => (line.Amount || 0) < 0)) return false;
  const text = (line: (typeof lines)[number]) => [line.SalesItemLineDetail?.ItemRef?.name, line.Description].filter(Boolean).join(" ");
  const charges = lines.filter((line) => line.Amount).map(text);
  if (charges.some((charge) => /\bdeposit\b/i.test(charge))) return charges.every(asksForDeposit);
  const notes = [invoice.CustomerMemo?.value, invoice.PrivateNote, ...lines.filter((line) => !line.Amount).map(text)].filter(Boolean).join(" \n ");
  return asksForDeposit(notes) && !DEPOSIT_TERMS.test(notes);
}
/** How many times money has come in on an invoice, counting a deposit entered on the invoice itself. */
export function paymentCount(invoice: QboInvoice) {
  return (invoice.LinkedTxn || []).filter(({ TxnType }) => TxnType === "Payment").length + (Number(invoice.Deposit) > 0 ? 1 : 0);
}
export interface PaidInvoice { state: InvoiceState; deposit: boolean; payments: number }
/** The money received is a deposit: a deposit invoice paid in full, or the first part payment on an invoice for the full amount. */
export function holdsDeposit({ state, deposit, payments }: PaidInvoice) {
  return deposit ? state === "paid" : state === "partial" && payments <= 1;
}
/** The project's payment status, or null while no invoice has gone out. Uses the portal's own payment words. */
export function projectPayment(invoices: PaidInvoice[]) {
  const issued = invoices.filter(({ state }) => state !== "void" && state !== "draft");
  if (!issued.length) return null;
  if (issued.some(({ state }) => state === "overdue")) return "Overdue";
  if (issued.every(holdsDeposit)) return "Deposit received";
  if (issued.every(({ state }) => state === "paid")) return "Paid";
  return issued.some(({ state }) => state === "paid" || state === "partial") ? "Partially paid" : "Deposit requested";
}
