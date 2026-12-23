// How much of the portal is backed by Smartsheet and SharePoint.
import { showsInPortal } from "./policy";
import type { Project } from "./types";

export type CoverageProject = Pick<Project, "_id" | "name" | "archived" | "filesFolder" | "filesSync"> & {
  smartsheet?: { rowId: number; snapshot?: { archived?: boolean } };
  sheetQuoteRows?: { rowId: number }[];
  documents?: { sourceItemId?: string }[];
};
/** `shown` is false for a project the portal hides, so there is no page to open. */
export interface CoverageGap { id: string; name: string; reason: string; shown: boolean }
export interface Coverage {
  /** Projects that are not archived. The figures below are out of these. */
  total: number;
  hidden: number;
  both: number;
  /** `quoteOnly` projects have attached quote rows but no row of their own. */
  sheet: { covered: number; quoteOnly: number; gaps: CoverageGap[] };
  /** `empty` projects have a folder that syncs but has brought in no files. */
  files: { covered: number; empty: number; gaps: CoverageGap[] };
}
/** Folders are checked many times a day, so a day without a check means it has stopped. */
const STALE_MS = 24 * 3600 * 1000;

export function portalCoverage(projects: CoverageProject[], now = new Date()): Coverage {
  const shown = projects.filter((project) => !project.archived).sort((a, b) => a.name.localeCompare(b.name));
  const result: Coverage = { total: shown.length, hidden: projects.length - shown.length, both: 0, sheet: { covered: 0, quoteOnly: 0, gaps: [] }, files: { covered: 0, empty: 0, gaps: [] } };
  for (const project of shown) {
    const gap = (reason: string) => ({ id: project._id, name: project.name, reason, shown: showsInPortal(project) });
    const onSheet = Boolean(project.smartsheet || project.sheetQuoteRows?.length);
    if (!onSheet) result.sheet.gaps.push(gap("No ticked Smartsheet row, so it is hidden from the portal"));
    else {
      result.sheet.covered++;
      if (!project.smartsheet) result.sheet.quoteOnly++;
    }
    const problem = filesProblem(project, onSheet, now);
    if (problem) result.files.gaps.push(gap(problem));
    else {
      result.files.covered++;
      if (!project.documents?.some((document) => document.sourceItemId)) result.files.empty++;
      if (onSheet) result.both++;
    }
  }
  return result;
}
function filesProblem({ filesFolder, filesSync }: CoverageProject, onSheet: boolean, now: Date) {
  if (filesSync?.error) return filesSync.error;
  // Only files that look like this project's. Files that could be anyone's never hold a project back.
  if (filesSync?.waiting) return `${filesSync.waiting} file${filesSync.waiting === 1 ? "" : "s"} suggested from a shared folder, to approve or reject under Files`;
  if (!onSheet) return "Not checked automatically, because no Smartsheet row is linked";
  if (!filesSync) return "Not checked yet";
  if (!filesFolder) return "No SharePoint folder found";
  if (now.getTime() - Date.parse(filesSync.at) > STALE_MS) return "Not checked in the last day";
  return "";
}
