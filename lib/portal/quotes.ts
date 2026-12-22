// Quote files and where each quote stands. Safe to use in the browser.
import type { PortalDocument, Project, Scope } from "./types";
import { currentScopes, quoteReady } from "./requests";

export const careTypes = [
  { code: "ALL", label: "Whole project" },
  { code: "MC", label: "Memory Care" },
  { code: "AL", label: "Assisted Living" },
  { code: "IL", label: "Independent Living" },
] as const;

type QuoteFile = Pick<PortalDocument, "id" | "name" | "category" | "historical" | "removed" | "sourceModified" | "ingestedAt">;
/** Quote files SBD has not sent, newest first: found in SharePoint or uploaded, and not already a quote's current document. */
export function quoteFiles<D extends QuoteFile>(project: { documents: D[]; scopes: Pick<Scope, "documentId">[] }) {
  const sent = new Set(project.scopes.map((scope) => scope.documentId));
  const at = (doc: QuoteFile) => doc.sourceModified || doc.ingestedAt || "";
  const unsent = project.documents.filter((doc) => doc.category === "Quotes" && !doc.historical && !sent.has(doc.id))
    .sort((a, b) => at(b).localeCompare(at(a)));
  return { ready: unsent.filter((doc) => !doc.removed), removed: unsent.filter((doc) => doc.removed) };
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

/** One plain status for each quote, worded for whoever is reading it. */
export function quoteStatus(project: Parameters<typeof quoteReady>[0], scope: Scope, staff: boolean) {
  if (scope.changesRequested) return "Changes requested";
  if (scope.approval === "Approved") return "Approved";
  if (!quoteReady(project, scope)) return staff ? "Not sent" : "In preparation";
  return staff ? "Waiting on client" : "Waiting for your approval";
}
/** The status of a project's quotes taken together. */
export function quotesStatus(project: Parameters<typeof quoteReady>[0] & Pick<Project, "scopes" | "request">, staff: boolean) {
  const all: string[] = currentScopes(project).map((scope) => quoteStatus(project, scope, staff));
  if (!all.length) return "";
  return ["Changes requested", "Waiting on client", "Waiting for your approval", "Not sent", "In preparation"].find((status) => all.includes(status)) || "Approved";
}
