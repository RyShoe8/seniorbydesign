/** The parts of a project page, in the order they are shown. */
export const projectSections = [["quotes", "Quotes"], ["documents", "Files"], ["orders", "Order & payment"], ["photos", "Before & after photos"], ["contacts", "People & history"], ["overview", "Project details"]] as const;
export type ProjectSection = (typeof projectSections)[number][0];

// Emails and bookmarks point at the names on the left, so they must keep opening the right part.
const inside: Record<string, ProjectSection> = { approvals: "quotes", presentation: "documents", payment: "orders", updates: "orders", activity: "contacts", team: "contacts" };

/** The part a link such as #payment opens, and what to bring into view. Without a name in the link, nothing in particular. */
export function sectionFromHash(hash: string): { section: ProjectSection; target?: string } {
  if (hash.startsWith("quote-")) return { section: "quotes", target: hash };
  if (projectSections.some(([key]) => key === hash)) return { section: hash as ProjectSection };
  // These two sit part-way down their part; the others are at the top of it.
  if (inside[hash]) return { section: inside[hash], ...(["payment", "activity"].includes(hash) ? { target: hash } : {}) };
  return { section: "overview" };
}
