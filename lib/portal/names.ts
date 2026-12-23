// How a project's name is shown to people. The stored name is left exactly as written on the sheet, because
// sheet rows, SharePoint folders and QuickBooks invoices are matched on it. Never save what these return.
import type { Project } from "./types";

export const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware",
  DC: "District of Columbia", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota",
  MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
/** Also senior living shorthand (assisted and independent living), so these count as a state only if the location does not disagree. */
const CARE = ["AL", "IL"];

/** Splits "Grand Blanc, MI 48439" into its city and state. A place with no state keeps all its text as the city. */
export function splitLocation(location = ""): { city: string; state: string } {
  const place = location.trim().replace(/[\s,]+\d{5}(-\d{4})?$/, "");
  const [, city, last] = /^(?:(.*?)\s*,\s*)?([^,]+)$/.exec(place) || [];
  if (last) {
    const code = last.trim().toUpperCase().replace(/\./g, "");
    if (STATES[code]) return { city: city || "", state: code };
    // "New York" alone is as likely to be the city, so a full name counts only after a comma.
    const named = city && Object.keys(STATES).find((key) => STATES[key].toUpperCase() === code);
    if (named) return { city, state: named };
    const [, town, end] = /^(.+)\s([A-Z]{2})$/.exec(place) || [];
    if (STATES[end]) return { city: town, state: end };
  }
  return { city: location.trim(), state: "" };
}

/** The state written at the front of a name, and the name without it. */
function splitPrefix(name: string, location: string) {
  const [, code, before, after, rest] = /^\s*([A-Z]{2})(\s*)[-–—](\s*)(\S.*)$/.exec(name) || [];
  const place = splitLocation(location).state;
  if (!STATES[code]) return { state: place, rest: name };
  // "CO-OP House" is not in Colorado: with no space around the dash, the location has to agree.
  const unsure = (!before && !after) ? place !== code : CARE.includes(code) && Boolean(place) && place !== code;
  return unsure ? { state: place, rest: name } : { state: code, rest };
}

const squash = (text: string) => text.toLowerCase().replace(/^\s*\d+\s*-\s*/, "").replace(/\b(llc|inc|lp|corp)\b\.?/g, "").replace(/[^a-z0-9]/g, "");
function isClient(part: string, client: string) {
  const target = squash(client);
  if (!target) return false;
  const initials = client.split(/[^A-Za-z0-9]+/).filter((word) => word && !/^(llc|inc|lp|of|and|the)$/i.test(word)).map((word) => word[0].toUpperCase()).join("");
  return squash(part) === target || (initials.length >= 3 && part.trim() === initials);
}

type Named = Pick<Project, "name"> & { location?: string };
/** The name people read: no state in front, no repeat of the client, and even spacing around dashes. */
export function projectTitle(project: Named, client = ""): string {
  const parts = splitPrefix(project.name, project.location || "").rest.split(/\s+[-–—]+\s*|\s*[-–—]+\s+/).map((part) => part.trim()).filter(Boolean);
  const kept = parts.flatMap((part, index) => {
    if (!index || !client) return [part];
    // "Renew Reit (Memory Care)" gives up the client and keeps what tells the job apart.
    const [, lead, note] = /^([^()]+?)\s*(\(.*)$/.exec(part) || [];
    if (lead && isClient(lead, client)) return [note];
    const balanced = part.split("(").length === part.split(")").length;
    return balanced && isClient(part, client) ? [] : [part];
  });
  return kept.join(" - ").replace(/ - \(/g, " (").replace(/\s+/g, " ").trim() || project.name;
}
/** The project's two-letter state, from the front of its name or else its location. Blank when neither says. */
export const projectState = (project: Named) => splitPrefix(project.name, project.location || "").state;

/** Projects from the API carry these two. Anything else falls back to the name alone. */
type Shown = Named & { title?: string; state?: string };
export const titleOf = (project: Shown) => project.title ?? projectTitle(project);
export const stateOf = (project: Shown) => project.state ?? projectState(project);
/** Where the project is, with its state even when the sheet's City and State are blank. */
export function placeOf(project: Shown) {
  const state = stateOf(project), location = project.location || "";
  if (!location) return STATES[state] || "";
  return !state || splitLocation(location).state ? location : `${location}, ${state}`;
}
/** Everything a search should find a project by: how it is shown, how the sheet writes it, and its state in full. */
export const searchName = (project: Shown) => `${titleOf(project)} ${project.name} ${placeOf(project)} ${STATES[stateOf(project)] || ""}`;
/** Every state in a list of projects, by name, for a filter. */
export const statesOf = (projects: Shown[]) => [...new Set(projects.map(stateOf).filter(Boolean))].sort((a, b) => STATES[a].localeCompare(STATES[b]));
