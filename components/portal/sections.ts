/** The tabs of a project page. */
export const projectSections = [["overview", "Overview"], ["quotes", "Quote & approval"], ["documents", "Files"], ["photos", "Photos"], ["orders", "Order & payment"], ["contacts", "People & history"]] as const;
export type ProjectSection = (typeof projectSections)[number][0];

// Emails and bookmarks point at the names on the left, so they must keep opening the right tab.
const inside: Record<string, ProjectSection> = { approvals: "quotes", presentation: "documents", payment: "orders", updates: "orders", activity: "contacts", team: "contacts" };

/** The tab a link such as #payment opens, and the part of that tab to bring into view. */
export function sectionFromHash(hash: string): { section: ProjectSection; target?: string } {
  if (hash.startsWith("quote-")) return { section: "quotes", target: hash };
  if (projectSections.some(([key]) => key === hash)) return { section: hash as ProjectSection };
  // These two sit part-way down their tab; the others are at the top of it.
  if (inside[hash]) return { section: inside[hash], ...(["payment", "activity"].includes(hash) ? { target: hash } : {}) };
  return { section: "overview" };
}
