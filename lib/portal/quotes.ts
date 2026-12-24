// Quote files and where each quote stands. Safe to use in the browser.
import type { PortalDocument, Project, QuoteKind, Scope } from "./types";
import { decidingScopes, projectStage, quoteReady, quoteWord, sheetText } from "./requests";

export const careTypes = [
  { code: "ALL", label: "Whole project" },
  { code: "MC", label: "Memory Care" },
  { code: "AL", label: "Assisted Living" },
  { code: "IL", label: "Independent Living" },
] as const;

type QuoteFile = Pick<PortalDocument, "id" | "name" | "category" | "historical" | "removed" | "skipped" | "sourceModified" | "ingestedAt" | "sharepointPending">;
/** Quote files SBD has not sent, newest first: found in SharePoint or uploaded, and not already a quote's current document. */
export function quoteFiles<D extends QuoteFile>(project: { documents: D[]; scopes: Pick<Scope, "documentId">[] }) {
  const sent = new Set(project.scopes.map((scope) => scope.documentId));
  const at = (doc: QuoteFile) => doc.sourceModified || doc.ingestedAt || "";
  const unsent = project.documents.filter((doc) => doc.category === "Quotes" && !doc.historical && !sent.has(doc.id))
    .sort((a, b) => at(b).localeCompare(at(a)));
  return {
    ready: unsent.filter((doc) => !doc.removed), removed: unsent.filter((doc) => doc.removed),
    // Sent or replaced before the portal could save them to SharePoint.
    unsaved: project.documents.filter((doc) => doc.sharepointPending && !unsent.includes(doc)),
  };
}

/** Staff skipped the quote files that were waiting, so there is nothing to send until another file arrives. */
export function quotesSkipped(project: Parameters<typeof quoteFiles>[0]) {
  const { ready, removed } = quoteFiles(project);
  return !ready.length && removed.some((doc) => doc.skipped);
}

type Known = Pick<Project, "scopes" | "request"> & { sheetQuoteRows?: { quote: string; name: string }[] };
/** The quote number and care type a file most likely belongs to. Staff confirm both before sending. */
export function guessQuote(name: string, project: Known) {
  const text = name.replace(/_/g, " ");
  const sheetRows = project.sheetQuoteRows || [];
  const known = [...new Set([...project.scopes.map((scope) => scope.quote), ...sheetRows.map((row) => row.quote), ...(project.request?.quoteReference || "").split(/[,;&\s]+/)])].filter(Boolean);
  const named = known.find((quote) => new RegExp(`(^|[^a-z0-9])${quote.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`, "i").test(text));
  // "Quote 747", "Quote #747", "Quote No. 747"; not the date in "Quote 12-8-26".
  const written = text.match(/\bquote\s*(?:number|no\.?|#)?\s*[-#:]?\s*(\d{3,6})(?![\d./-]*\d)/i)?.[1];
  const quote = named || written || (known.length === 1 ? known[0] : "");
  const existing = project.scopes.find((scope) => scope.quote === quote);
  const care = (value: string) => careTypes.find(({ code, label }) => new RegExp(`\\b(${code}|${label})\\b`, "i").test(value) && code !== "ALL")?.code;
  const code = existing?.code || care(text) || care(sheetRows.find((row) => row.quote === quote)?.name || "") || "ALL";
  return { quote, code };
}

/** Whether the next file is likely the first budget or the final quote. Empty when only staff can say. */
export function guessKind(project: Parameters<typeof projectStage>[0], quote: string): QuoteKind | "" {
  const existing = project.scopes.find((scope) => scope.quote === quote);
  // A revision is the same kind as before, unless its budget is already approved.
  if (existing?.kind && !(existing.kind === "budget" && existing.approval === "Approved")) return existing.kind;
  if (project.scopes.some((scope) => scope.kind === "budget" && scope.approval === "Approved")) return "final";
  return ["New Request", "Scoping", "Quote in Progress", "Quote Sent", "Awaiting Approval", undefined].includes(projectStage(project)) ? "" : "final";
}

/** One plain status for each quote, worded for whoever is reading it. */
export function quoteStatus(project: Parameters<typeof quoteReady>[0], scope: Scope, staff: boolean) {
  if (scope.changesRequested) return "Changes requested";
  if (scope.approval === "Approved") return scope.kind === "budget" ? "Budget approved" : "Approved";
  if (!quoteReady(project, scope)) return staff ? "Not sent" : "In preparation";
  return staff ? "Waiting on client" : "Waiting for your approval";
}
/** The status of a project's quotes taken together. */
export function quotesStatus(project: Parameters<typeof quoteReady>[0] & Pick<Project, "scopes" | "request">, staff: boolean) {
  const all: string[] = decidingScopes(project).map((scope) => quoteStatus(project, scope, staff));
  if (!all.length) return "";
  return ["Changes requested", "Waiting on client", "Waiting for your approval", "Not sent", "In preparation", "Budget approved"].find((status) => all.includes(status)) || "Approved";
}

export interface HistoryEvent { _id: string; action: string; at: string; email?: string; note?: string; quote?: string; sheetStatus?: string; kind?: QuoteKind }
export interface HistoryStep {
  id: string; title: string; note?: string; by?: string; sheet?: boolean;
  /** Missing when the portal has no record of when this happened. Never a guess. */
  at?: string;
  /** Who had to act next. Missing for entries that didn't hand anything over. */
  with?: "sbd" | "client";
}
const SENT = ["send-quote", "add-quote", "bind-quote"];
/** The request and each quote's handoffs between SBD and the client, oldest first. */
export function quoteHistory(project: Parameters<typeof quoteReady>[0] & Pick<Project, "scopes" | "request">, events: HistoryEvent[], staff: boolean): HistoryStep[] {
  const steps: (HistoryStep & { order: string })[] = [];
  const add = (step: HistoryStep, order = step.at || "") => steps.push({ ...step, order });
  const client = staff ? "The client" : "You", toClient = staff ? "the client" : "you";
  const oldest = [...events].sort((a, b) => a.at.localeCompare(b.at));
  const submitted = oldest.find((event) => event.action === "submit-request");
  const received = project.request?.receivedAt || submitted?.at;
  if (project.request) add({ id: "received", title: "SBD received the request", at: received, with: "sbd" });
  const sent = new Set<string>();
  for (const event of oldest) {
    const quote = event.quote || "", what = `${quoteWord(event)} ${quote}`, base = { id: event._id, at: event.at, by: event.email };
    if (SENT.includes(event.action)) {
      add({ ...base, title: `SBD sent ${sent.has(quote + (event.kind || "")) || event.action === "bind-quote" ? "a revised " : ""}${what} to ${toClient}`, with: "client" });
      sent.add(quote); sent.add(quote + (event.kind || ""));
    } else if (event.action === "reopen") add({ ...base, title: `SBD asked ${toClient} to review ${what} again`, note: event.note, with: "client" });
    else if (event.action === "request-changes") add({ ...base, title: `${client} asked for changes to ${what}`, note: event.note, with: "sbd" });
    else if (event.action === "approve") add({ ...base, title: `${client} approved ${what}`, with: "sbd" });
    else if (event.sheetStatus) add({ id: event._id, at: event.at, title: `Smartsheet status changed to \u201c${sheetText(event.sheetStatus)}\u201d`, sheet: true });
  }
  // Quotes sent or approved before the portal kept a history.
  for (const scope of project.scopes) {
    const own = oldest.filter((event) => event.quote === scope.quote);
    const decided = scope.approval === "Approved" || scope.changesRequested;
    if (!sent.has(scope.quote) && (decided || quoteReady(project, scope)))
      add({ id: `sent-${scope.quote}`, title: `SBD sent quote ${scope.quote} to ${toClient}`, with: "client" }, own[0]?.at || "9");
    if (scope.approval === "Approved" && !own.some((event) => event.action === "approve"))
      add({ id: `approved-${scope.quote}`, title: `${client} approved quote ${scope.quote}`, with: "sbd" }, "9");
  }
  // An undated entry goes just before the dated one it led to.
  return steps.sort((a, b) => a.order.localeCompare(b.order) || Number(Boolean(a.at)) - Number(Boolean(b.at)))
    .map(({ order, ...step }) => step);
}
