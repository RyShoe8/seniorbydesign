import { randomUUID } from "crypto";
import { collections, transaction } from "../portal/db";
import { announceProject, baselineProjects } from "../portal/client-updates";
import { projectTitle } from "../portal/names";
import { PortalError, showsInPortal } from "../portal/policy";
import { normalizedPayment, paymentLabel } from "../portal/requests";
import type { Project } from "../portal/types";
import { quickbooksConfigured, readConnection, readCustomers, readInvoices, redirectUri, type Connection } from "./client";
import { invoiceNames, invoiceState, isDeposit, matchInvoice, paymentCount, projectPayment, type InvoiceState, type MatchProject } from "./match";

/** Invoices from this long before the first check are read. The start date is then kept, so none drop out later. */
const LOOKBACK_MONTHS = 24;
const LOCK_MINUTES = 3;

export interface StoredInvoice {
  _id: string;
  realmId: string;
  number: string;
  customerId: string;
  customer: string;
  names: string[];
  date: string;
  due: string;
  total: number;
  balance: number;
  /** It asks only for a deposit, not the full amount. */
  deposit: boolean;
  /** A person said which of the two it asks for. The sync never changes that. */
  asksFor?: { deposit: boolean; by: string; at: Date };
  /** How many times money has come in on it. */
  payments: number;
  /** QuickBooks emailed it. Stays set, so editing a sent invoice doesn't make it unsent. */
  emailed: boolean;
  emailedAt?: string;
  /** A person said it went out another way. */
  marked?: { by: string; at: Date };
  state: InvoiceState;
  /** Its state on the very first check. While that and the balance are unchanged, the invoice is old news and emails nobody. */
  historic?: InvoiceState;
  projectId?: string;
  /** How it got its project. A person's choice is never changed by the matching. */
  matchedBy?: "names" | "customer" | "staff";
  candidates: string[];
  clientKnown: boolean;
  /** Not for the portal, as decided by a person. */
  ignored?: boolean;
}
interface SyncState { _id: "state"; since?: string; loaded?: string[]; lastSyncAt?: Date; lastError?: string; lockedUntil?: Date; lockId?: string }
/** "Every invoice for this QuickBooks customer belongs to this project", as chosen by a person. */
interface CustomerRule { _id: string; projectId: string }

async function stores() {
  const c = await collections();
  return {
    ...c,
    invoices: c.db.collection<StoredInvoice>("portalQuickBooksInvoices"),
    rules: c.db.collection<CustomerRule>("portalQuickBooksRules"),
    state: c.db.collection<SyncState>("portalQuickBooksState"),
  };
}
/** Today in SBD's time zone (Eastern), so an invoice is not called late the evening before. */
export const today = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(now);
const emailedNow = (status?: string) => status === "EmailSent";

/** One run at a time: two would both renew the sign-in, and could both announce the same change. */
async function locked<T>(run: () => Promise<T>): Promise<T> {
  const { state } = await stores(), now = new Date(), lockId = randomUUID();
  await state.updateOne({ _id: "state" }, { $setOnInsert: { _id: "state" } }, { upsert: true });
  const taken = await state.updateOne(
    { _id: "state", $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lt: now } }] },
    { $set: { lockedUntil: new Date(now.getTime() + LOCK_MINUTES * 60_000), lockId } },
  );
  if (!taken.matchedCount) throw new PortalError("QuickBooks is being checked right now. Please try again in a minute.", 409);
  try { return await run(); } finally {
    await state.updateOne({ _id: "state", lockId }, { $unset: { lockedUntil: "", lockId: "" } });
  }
}

async function matchProjects(): Promise<MatchProject[]> {
  const c = await collections();
  const names = new Map((await c.organizations.find({}).toArray()).map((org) => [org._id, org.name]));
  return (await c.projects.find({}).project<Pick<Project, "_id" | "name" | "companyId" | "operatorId">>({ name: 1, companyId: 1, operatorId: 1 }).toArray())
    .map((project) => ({ _id: project._id, name: project.name, owners: [...new Set([names.get(project.companyId), names.get(project.operatorId)].filter((name): name is string => Boolean(name)))] }));
}
type Placement = Pick<StoredInvoice, "projectId" | "matchedBy" | "candidates" | "clientKnown">;
function place(invoice: { customerId: string; names: string[] }, prior: Partial<StoredInvoice> | undefined, projects: MatchProject[], rules: Map<string, string>): Placement {
  const exists = (id?: string) => Boolean(id && projects.some((project) => project._id === id));
  const match = matchInvoice(invoice.names, projects), base = { candidates: match.candidates, clientKnown: match.clientKnown };
  if (prior?.ignored) return base;
  if (prior?.matchedBy === "staff" && exists(prior.projectId)) return { ...base, projectId: prior.projectId, matchedBy: "staff" };
  const rule = rules.get(invoice.customerId);
  if (exists(rule)) return { ...base, projectId: rule, matchedBy: "customer" };
  // A match already in use is kept while it still fits, so adding a similar project doesn't undo it.
  if (prior?.matchedBy === "names" && prior.projectId && match.candidates.includes(prior.projectId)) return { ...base, projectId: prior.projectId, matchedBy: "names" };
  return match.projectId ? { ...base, projectId: match.projectId, matchedBy: "names" } : base;
}

/**
 * Brings one project's payment status in line with its invoices. It acts only when the invoices say
 * something new, so a status a person sets by hand stands until the next change in QuickBooks.
 */
async function applyPayment(projectId: string, invoices: Pick<StoredInvoice, "state" | "historic" | "deposit" | "payments" | "number">[]) {
  const c = await collections();
  const next = projectPayment(invoices);
  const saved = await transaction(async (session) => {
    const project = await c.projects.findOne({ _id: projectId }, { session });
    if (!project || (next ?? undefined) === project.quickbooks?.payment) return false;
    const before = { payment: project.payment, paymentDetail: project.paymentDetail }, version = project.version;
    if (next) {
      project.quickbooks = { payment: next, before: project.quickbooks?.before ?? before };
      project.paymentDetail = next;
      project.payment = normalizedPayment(next);
    } else {
      // Its invoices were moved, voided or deleted: put back what was there before QuickBooks, unless a person has since changed it.
      if (paymentLabel(project) === project.quickbooks!.payment) {
        project.payment = project.quickbooks!.before.payment;
        if (project.quickbooks!.before.paymentDetail) project.paymentDetail = project.quickbooks!.before.paymentDetail;
        else delete project.paymentDetail;
      }
      delete project.quickbooks;
      // Lets the sheet's Status set the payment again at its next sync.
      if (project.smartsheet) delete project.smartsheet.snapshot.payment;
    }
    project.version++;
    project.workflowTouched = true;
    project.updatedAt = new Date();
    if (!(await c.projects.replaceOne({ _id: projectId, version }, project, { session })).matchedCount)
      throw new PortalError("Project changed during the check; it will be retried", 409);
    await c.events.insertOne({
      _id: randomUUID(), projectId, action: "quickbooks-sync", actorId: "quickbooks", email: "QuickBooks", at: new Date(),
      note: next ? `Payment set to ${next} from ${invoices.filter(({ state }) => !["void", "draft"].includes(state)).map(({ number }) => `invoice ${number}`).join(", ")}` : "No invoices are matched any more, so the earlier payment status was put back",
      before, after: { payment: project.payment, paymentDetail: project.paymentDetail },
    }, { session });
    return true;
  });
  if (!saved) return false;
  // Emails go out only for something that happened since the first check, not for loading or re-matching old invoices.
  const news = Boolean(next) && invoices.some(({ state, historic }) => state !== "draft" && state !== "void" && state !== historic);
  await announceProject(projectId, { quiet: !news });
  return true;
}
async function applyPayments(realmId: string, only?: string[]) {
  const { invoices, projects } = await stores();
  const grouped = new Map<string, StoredInvoice[]>();
  for (const invoice of await invoices.find({ realmId, projectId: only ? { $in: only } : { $exists: true } }).toArray())
    grouped.set(invoice.projectId!, [...(grouped.get(invoice.projectId!) || []), invoice]);
  const tracked = await projects.find({ quickbooks: { $exists: true }, ...(only ? { _id: { $in: only } } : {}) }).project({ _id: 1 }).toArray();
  let updated = 0; const problems: string[] = [];
  for (const id of new Set([...grouped.keys(), ...tracked.map((project) => String(project._id))])) {
    try { if (await applyPayment(id, grouped.get(id) || [])) updated++; }
    catch (error) {
      // One project's problem must not stop the others.
      if (!(error instanceof PortalError)) console.error("QuickBooks payment update failed", id, error);
      problems.push(id);
    }
  }
  return { updated, problems };
}

async function check(connection: Connection) {
  const { invoices: store, rules: ruleStore, state } = await stores();
  const { realmId } = connection, saved = await state.findOne({ _id: "state" });
  const start = new Date();
  start.setUTCMonth(start.getUTCMonth() - LOOKBACK_MONTHS);
  const since = saved?.since || start.toISOString().slice(0, 10);
  const first = !saved?.loaded?.includes(realmId);
  // Everything is read before anything is stored, so a failed check changes nothing.
  const customers = new Map((await readCustomers(connection)).map((customer) => [customer.Id, customer]));
  const found = await readInvoices(connection, since);
  const prior = new Map((await store.find({ realmId }).toArray()).map((invoice) => [invoice._id, invoice]));
  if (!found.length && prior.size) throw new PortalError("QuickBooks returned no invoices, so nothing was changed", 502);
  const projects = await matchProjects(), day = today();
  const rules = new Map((await ruleStore.find({}).toArray()).filter((rule) => rule._id.startsWith(`${realmId}:`)).map((rule) => [rule._id.slice(realmId.length + 1), rule.projectId]));
  const next = found.map((invoice): StoredInvoice => {
    const _id = `${realmId}:${invoice.Id}`, old = prior.get(_id);
    const customerId = invoice.ProjectRef?.value || invoice.CustomerRef?.value || "";
    const emailed = Boolean(old?.emailed || emailedNow(invoice.EmailStatus));
    const facts = { total: Number(invoice.TotalAmt) || 0, balance: Number(invoice.Balance) || 0, due: invoice.DueDate || "", sent: emailed || Boolean(old?.marked) };
    const current = invoiceState(facts, day), names = invoiceNames(invoice, customers);
    const historic = first ? current : old?.balance === facts.balance ? old.historic : undefined;
    // QuickBooks can leave the linked payments out of an answer, so the last known count is kept while money is still on the invoice.
    const payments = facts.balance < facts.total ? paymentCount(invoice) || old?.payments || 0 : 0;
    const emailedAt = invoice.DeliveryInfo?.DeliveryTime || old?.emailedAt;
    return {
      _id, realmId, number: invoice.DocNumber || invoice.Id, customerId,
      customer: customers.get(customerId)?.FullyQualifiedName || invoice.ProjectRef?.name || invoice.CustomerRef?.name || "", names,
      date: invoice.TxnDate || "", due: facts.due, total: facts.total, balance: facts.balance, payments,
      deposit: old?.asksFor?.deposit ?? isDeposit(invoice), ...(old?.asksFor ? { asksFor: old.asksFor } : {}),
      emailed, ...(emailedAt ? { emailedAt } : {}), ...(old?.marked ? { marked: old.marked } : {}),
      state: current, ...(historic ? { historic } : {}), ...(old?.ignored ? { ignored: true } : {}),
      ...place({ customerId, names }, old, projects, rules),
    };
  });
  const ids = new Set(next.map((invoice) => invoice._id));
  const changed = next.filter((invoice) => JSON.stringify(sorted(invoice)) !== JSON.stringify(sorted(prior.get(invoice._id))));
  if (changed.length) await store.bulkWrite(changed.map((invoice) => ({ replaceOne: { filter: { _id: invoice._id }, replacement: invoice, upsert: true } })));
  const gone = [...prior.keys()].filter((id) => !ids.has(id));
  if (gone.length) await store.deleteMany({ _id: { $in: gone } });
  await state.updateOne({ _id: "state" }, { $set: { since }, $addToSet: { loaded: realmId } }, { upsert: true });
  // A project no client has been told about yet starts from where it stands now, so its next change is announced.
  await baselineProjects(await (await collections()).projects.find({ clientNotified: { $exists: false } }).toArray());
  const result = await applyPayments(realmId);
  await state.updateOne({ _id: "state" }, { $set: { lastSyncAt: new Date(), lastError: "" } });
  return { invoices: next.length, projectsUpdated: result.updated, retrying: result.problems.length };
}
const sorted = (value?: object) => value && Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a.localeCompare(b)));

/** Run on a schedule and by the "Check now" button. Does nothing until QuickBooks is connected. */
export async function syncQuickBooks() {
  if (!quickbooksConfigured()) return { skipped: "QuickBooks is not set up" };
  if (!(await readConnection())) return { skipped: "QuickBooks is not connected" };
  return locked(async () => {
    // Read again now that no other run can be renewing it.
    const connection = await readConnection();
    if (!connection) return { skipped: "QuickBooks is not connected" };
    try { return await check(connection); }
    catch (error) {
      const message = error instanceof PortalError ? error.message : "QuickBooks could not be reached. It will be tried again.";
      await (await stores()).state.updateOne({ _id: "state" }, { $set: { lastError: message } });
      throw error instanceof PortalError ? error : Object.assign(new PortalError(message, 502), { cause: error });
    }
  });
}

type Actor = { id: string; email: string };
export type InvoiceAction =
  | { action: "match"; projectId: string; always: boolean }
  | { action: "ignore" } | { action: "unmatch" } | { action: "mark-sent" } | { action: "unmark-sent" }
  | { action: "asks-for"; deposit: boolean };
/** A staff decision about one invoice, applied to the projects it touches straight away. */
export async function decideInvoice(actor: Actor, id: string, decision: InvoiceAction) {
  const connection = await readConnection();
  if (!connection) throw new PortalError("QuickBooks is not connected", 409);
  return locked(async () => {
    const { invoices, rules, projects } = await stores();
    const invoice = await invoices.findOne({ _id: id, realmId: connection.realmId });
    if (!invoice) throw new PortalError("Invoice not found", 404);
    const touched = new Set<string>([invoice.projectId].filter((value): value is string => Boolean(value)));
    const rule = `${invoice.realmId}:${invoice.customerId}`;
    if (decision.action === "match") {
      if (!(await projects.countDocuments({ _id: decision.projectId }))) throw new PortalError("Choose a project");
      await invoices.updateOne({ _id: id }, { $set: { projectId: decision.projectId, matchedBy: "staff" }, $unset: { ignored: "" } });
      touched.add(decision.projectId);
      if (decision.always && invoice.customerId) {
        await rules.updateOne({ _id: rule }, { $set: { projectId: decision.projectId } }, { upsert: true });
        const same: { [key: string]: unknown } = { realmId: invoice.realmId, customerId: invoice.customerId, ignored: { $ne: true }, matchedBy: { $ne: "staff" } };
        for (const other of await invoices.find(same).toArray()) if (other.projectId) touched.add(other.projectId);
        await invoices.updateMany(same, { $set: { projectId: decision.projectId, matchedBy: "customer" } });
      }
    } else if (decision.action === "ignore" || decision.action === "unmatch") {
      // Taking an invoice off a project also ends the "always" choice that would put it straight back.
      if (invoice.matchedBy === "customer" || (await rules.findOne({ _id: rule }))?.projectId === invoice.projectId) await rules.deleteOne({ _id: rule });
      await invoices.updateOne({ _id: id }, { $unset: { projectId: "", matchedBy: "" }, $set: { ignored: true } });
    } else if (decision.action === "asks-for") {
      await invoices.updateOne({ _id: id }, { $set: { deposit: decision.deposit, asksFor: { deposit: decision.deposit, by: actor.email, at: new Date() } } });
    } else {
      const marked = decision.action === "mark-sent" ? { by: actor.email, at: new Date() } : undefined;
      const state = invoiceState({ total: invoice.total, balance: invoice.balance, due: invoice.due, sent: invoice.emailed || Boolean(marked) }, today());
      await invoices.updateOne({ _id: id }, marked ? { $set: { marked, state } } : { $set: { state }, $unset: { marked: "" } });
    }
    const { problems } = await applyPayments(invoice.realmId, [...touched]);
    if (problems.length) throw new PortalError("Saved, but the project was being edited. Its payment status will update at the next check.", 409);
  });
}

const shown = ({ _id, number, customer, date, due, total, balance, state, deposit, payments, emailed, marked, projectId, matchedBy, candidates }: StoredInvoice) =>
  ({ id: _id, number, customer, date, due, total, balance, state, deposit, payments, emailed, marked: Boolean(marked), projectId, matchedBy, candidates });
export type ShownInvoice = ReturnType<typeof shown>;
const MOST = 300;
/** Everything the staff page shows. Invoices for clients who aren't in the portal are kept apart, newest first. */
export async function quickbooksStatus() {
  const { invoices, state, projects } = await stores();
  const connection = await readConnection(), saved = await state.findOne({ _id: "state" });
  const all = connection ? await invoices.find({ realmId: connection.realmId, state: { $ne: "void" } }).sort({ date: -1, _id: -1 }).toArray() : [];
  const matched = all.filter((invoice) => invoice.projectId);
  const open = all.filter((invoice) => !invoice.projectId && !invoice.ignored);
  const review = open.filter((invoice) => invoice.clientKnown || invoice.candidates.length), other = open.filter((invoice) => !review.includes(invoice));
  const clients = new Map((await (await collections()).organizations.find({ type: "company" }).toArray()).map((org) => [org._id, org.name]));
  let callback = "";
  try { callback = redirectUri(); } catch { /* Shown as missing on the page. */ }
  return {
    configured: quickbooksConfigured(), connected: Boolean(connection), expired: Boolean(connection?.expired), redirectUri: callback,
    connectedAt: connection?.connectedAt ?? null, connectedBy: connection?.connectedBy ?? "",
    lastSyncAt: saved?.lastSyncAt ?? null, lastError: connection ? saved?.lastError || "" : "",
    projects: (await projects.find({}).project<{ _id: string; name: string; archived: boolean } & Pick<Project, "companyId" | "location" | "smartsheet" | "sheetQuoteRows">>({ name: 1, companyId: 1, location: 1, archived: 1, "smartsheet.snapshot.archived": 1, "sheetQuoteRows.rowId": 1 }).toArray())
      .filter(showsInPortal).map((project) => ({ _id: project._id, title: projectTitle(project, clients.get(project.companyId)), archived: project.archived })).sort((a, b) => a.title.localeCompare(b.title)),
    counts: { matched: matched.length, review: review.length, other: other.length, ignored: all.filter((invoice) => invoice.ignored).length },
    unsent: matched.filter((invoice) => invoice.state === "draft").map(shown),
    review: review.slice(0, MOST).map(shown), matched: matched.slice(0, MOST).map(shown), other: other.slice(0, MOST).map(shown),
    ignored: all.filter((invoice) => invoice.ignored).slice(0, MOST).map(shown),
  };
}
export type QuickBooksStatus = Awaited<ReturnType<typeof quickbooksStatus>>;

/** Each project's invoices, for staff only. */
export async function projectInvoices(): Promise<Map<string, ShownInvoice[]>> {
  const grouped = new Map<string, ShownInvoice[]>();
  if (!quickbooksConfigured()) return grouped;
  const connection = await readConnection();
  if (!connection) return grouped;
  for (const invoice of await (await stores()).invoices.find({ realmId: connection.realmId, projectId: { $exists: true }, state: { $ne: "void" } }).sort({ date: 1, _id: 1 }).toArray())
    grouped.set(invoice.projectId!, [...(grouped.get(invoice.projectId!) || []), shown(invoice)]);
  return grouped;
}
