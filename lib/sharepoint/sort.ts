/**
 * Works out which project a file belongs to when several projects of one client share a SharePoint folder.
 * It only ever suggests: staff approve or reject each file or folder for each project (see shared.ts).
 *
 * A quote number is the strongest sign. After that, words that set one project's name apart from the
 * others ("Cabinet", "Carpet", "MC") are looked for in the file's name and its folders.
 */
import type { Project } from "../portal/types";
import { classifyFile } from "./files";

export interface SortProject { id: string; name: string; quotes: string[] }
export interface Suggestion { projectId: string | null; reason: string }

const DATES = /\b\d{1,2}[.\-/]\d{1,2}[.\-/]\d{2,4}\b|\b\d{6,8}\b/g;
const numbersIn = (text: string) => (text.replace(/_/g, " ").replace(DATES, " ").match(/(?<!\d)\d{3,}(?!\d)/g) || []);
/** Every quote number the portal or the sheet gives a project. */
export function sortProject(project: Pick<Project, "_id" | "name" | "scopes" | "request" | "sheetQuoteRows">): SortProject {
  const quotes = [
    ...project.scopes.map((scope) => scope.quote), project.request?.quoteReference, ...(project.request?.quoteReferences || []),
    ...(project.sheetQuoteRows || []).map((row) => row.quote),
  ];
  return { id: project._id, name: project.name, quotes: [...new Set(quotes.flatMap((quote) => numbersIn(String(quote ?? ""))))] };
}

const PLAIN = new Set(["the", "at", "of", "and", "a", "an", "in", "on", "for", "by", "to", "with", "sbd", "remodel", "project", "renew", "reit", "quote", "proposal"]);
/** Care types and general words turn up in many files, so they count for less than a word like "Cabinet". */
const WEAK = new Set(["al", "mc", "il", "design", "fee", "phase", "new", "build"]);
function parts(text: string) {
  return text.toLowerCase().replace(/_/g, " ")
    .replace(/memory care/g, "mc").replace(/assisted living/g, "al").replace(/independent living/g, "il").replace(/ff\s*&\s*e\b/g, "ffe")
    .replace(/\.[a-z0-9]{2,5}$/, "").split(/[^a-z0-9]+/).filter(Boolean)
    .map((word) => (word.length > 4 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}
/** "Built In" and "Built-In" in a file's name also count as the "BuiltIn" of a project's. */
function tokens(text: string) {
  const words = parts(text);
  return new Set([...words, ...words.slice(1).map((word, index) => words[index] + word)]);
}
const nameWords = (name: string) => [...new Set(parts(name.replace(/^\s*[A-Z]{2}\s*-\s*/, "")))].filter((word) => !PLAIN.has(word) && !/^\d+$/.test(word));

/** `path` is the file's place inside the shared folder, such as "Quotes/Quote 747.pdf". */
export function suggestProject(path: string, projects: SortProject[]): Suggestion {
  const steps = path.split("/"), file = steps.pop()!, folders = steps.join("/");
  for (const [text, where] of [[file, "name"], [folders, "folder"]] as const) {
    const found = numbersIn(text).flatMap((number) => {
      const owners = projects.filter((project) => project.quotes.includes(number));
      return owners.length === 1 ? [{ number, id: owners[0].id }] : [];
    });
    if (new Set(found.map((entry) => entry.id)).size === 1) return { projectId: found[0].id, reason: `Quote ${found[0].number} in the ${where}` };
    if (found.length) return { projectId: null, reason: "Names quotes from more than one project" };
  }
  const unknown = classifyFile(file, folders).category === "Quotes" && /(?:quote|proposal)\D{0,4}(\d{3,})/i.exec(file.replace(/_/g, " ").replace(DATES, " "))?.[1];
  if (unknown) return { projectId: null, reason: `Quote ${unknown} is not on any of these projects` };

  const names = projects.map((project) => nameWords(project.name));
  // Only words that tell the projects apart.
  const telling = names.map((own, index) => own.filter((word) => !names.every((other, at) => at === index || other.includes(word))));
  const inFile = tokens(file), inFolder = tokens(folders);
  const scores = telling.map((own) => {
    const hits = own.filter((word) => inFile.has(word) || inFolder.has(word));
    return { hits, score: hits.reduce((sum, word) => sum + (WEAK.has(word) ? 1 : 3), 0) };
  });
  const best = Math.max(...scores.map((entry) => entry.score)), winners = scores.filter((entry) => entry.score === best);
  if (best > 0 && winners.length === 1) {
    const { hits } = winners[0], word = hits.find((hit) => !WEAK.has(hit)) || hits[0];
    return { projectId: projects[scores.indexOf(winners[0])].id, reason: `“${word.length <= 2 ? word.toUpperCase() : word[0].toUpperCase() + word.slice(1)}” in the ${inFile.has(word) ? "name" : "folder"}` };
  }
  if (best > 0) return { projectId: null, reason: "Fits more than one project" };
  // Nothing sets it apart, so it most likely belongs to the community's main project, if there is just one.
  const main = projects.filter((_, index) => !telling[index].length);
  if (main.length === 1) return { projectId: main[0].id, reason: "Nothing in the name points to another project" };
  return { projectId: null, reason: "Nothing in the name points to one project" };
}
