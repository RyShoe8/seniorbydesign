/**
 * Works out which project a file belongs to when several projects of one client share a SharePoint folder.
 * It only ever suggests: staff approve or reject each file or folder for each project (see shared.ts).
 *
 * A quote number is the strongest sign. After that, words that set one project's name apart from the
 * others ("Cabinet", "Carpet", "MC") are looked for in the file's name and its folders.
 */
import type { Project } from "../portal/types";
import { classifyFile } from "./files";
import { documentFamily } from "./match";

export interface SortProject { id: string; name: string; quotes: string[] }
export interface Suggestion {
  projectId: string | null; reason: string;
  /** When several projects fit equally well, which ones. */
  fits?: string[];
  /** Projects the file can't belong to because it names only another care type, and why. */
  notFor?: { ids: string[]; reason: string };
}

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

const CARE = ["al", "mc", "il"];
/** The care types a text names. AL and IL are also states, so they are ignored where a project's name starts with that state. */
const careIn = (text: string, states: string[]) => parts(text).filter((word) => CARE.includes(word) && !states.includes(word));
const quoted = (word: string, name: string) => {
  const written = name.split(/[^A-Za-z0-9]+/).find((part) => parts(part)[0] === word);
  return `“${word === "ffe" ? "FF&E" : word.length <= 2 ? word.toUpperCase() : written || word}”`;
};

/**
 * Files with the same key are versions of one document. A quote's versions are often named differently, so only its
 * number and any words that aren't in a project's name count. Files the portal can't put in a category count as
 * documents: "DESIGN PLANS REV.1" is a version of a document only when it is saved in a folder such as Share External.
 */
export function versionKey(name: string, category: string, projects: SortProject[]) {
  const family = documentFamily(name.replace(/_/g, " "));
  if (category !== "Quotes") return `${category || "Documents"}:${family}`;
  const known = new Set(projects.flatMap((project) => parts(project.name)));
  const words = family.split(" ").filter((word) => !PLAIN.has(word) && !known.has(parts(word)[0]));
  return words.some((word) => /^\d{3,}$/.test(word)) ? `Quotes:${words.sort().join(" ")}` : `Quotes:${family}`;
}

/** `path` is the file's place inside the shared folder, such as "Quotes/Quote 747.pdf". */
export function suggestProject(path: string, projects: SortProject[]): Suggestion {
  const steps = path.split("/"), file = steps.pop()!, folders = steps.join("/");
  for (const [text, where] of [[file, "name"], [folders, "folder"]] as const) {
    const found = numbersIn(text).flatMap((number) => {
      const owners = projects.filter((project) => project.quotes.includes(number));
      return owners.length === 1 ? [{ number, id: owners[0].id }] : [];
    });
    if (new Set(found.map((entry) => entry.id)).size === 1) return { projectId: found[0].id, reason: `Quote ${found[0].number} in the ${where}` };
    if (found.length) return { projectId: null, reason: "Names quotes from more than one project", fits: [...new Set(found.map((entry) => entry.id))] };
  }
  const unknown = classifyFile(file, folders).category === "Quotes" && /(?:quote|proposal)\D{0,4}(\d{3,})/i.exec(file.replace(/_/g, " ").replace(DATES, " "))?.[1];
  if (unknown) return { projectId: null, reason: `Quote ${unknown} is not on any of these projects` };

  const names = projects.map((project) => nameWords(project.name));
  // Only words that tell the projects apart.
  const telling = names.map((own, index) => own.filter((word) => !names.every((other, at) => at === index || other.includes(word))));
  const inFile = tokens(file), inFolder = tokens(folders);
  // "AL" in a file's name rules out a project that is only MC, and the other way round.
  const states = projects.map((project) => /^\s*([A-Z]{2})\s*-/.exec(project.name)?.[1].toLowerCase() || "");
  const named = careIn(file, states), care = named.length ? named : careIn(folders, states);
  const out = projects.filter((project) => {
    const own = careIn(project.name.replace(/^\s*[A-Z]{2}\s*-/, ""), []);
    return care.length > 0 && own.length > 0 && !own.some((type) => care.includes(type));
  });
  const notFor = out.length ? { notFor: { ids: out.map((project) => project.id), reason: `${[...new Set(care)].map((type) => quoted(type, "")).join(" and ")} in the ${named.length ? "name" : "folder"}` } } : {};
  const scores = telling.map((own, index) => {
    if (out.includes(projects[index])) return { hits: [], score: 0 };
    const hits = own.filter((word) => inFile.has(word) || inFolder.has(word));
    return { hits, score: hits.reduce((sum, word) => sum + (WEAK.has(word) ? 1 : 3), 0) };
  });
  const best = Math.max(...scores.map((entry) => entry.score)), winners = scores.filter((entry) => entry.score === best);
  if (best > 0 && winners.length === 1) {
    const { hits } = winners[0], project = projects[scores.indexOf(winners[0])];
    const places = [hits.some((hit) => inFile.has(hit)) && "name", hits.some((hit) => !inFile.has(hit)) && "folder"].filter(Boolean).join(" and ");
    return { projectId: project.id, reason: `${hits.map((hit) => quoted(hit, project.name)).join(" and ")} in the ${places}`, ...notFor };
  }
  if (best > 0) return { projectId: null, reason: "Fits more than one project", fits: projects.filter((_, index) => scores[index].score === best).map((project) => project.id), ...notFor };
  // Nothing sets it apart, so it most likely belongs to the community's main project, if there is just one.
  const main = projects.filter((project, index) => !telling[index].length && !out.includes(project));
  if (main.length === 1) return { projectId: main[0].id, reason: "Nothing in the name points to another project", ...notFor };
  return { projectId: null, reason: "Nothing in the name points to one project", ...notFor };
}
