import { collections } from "@/lib/portal/db";
import type { Actor, Project, Organization } from "@/lib/portal/types";
import { pendingReports } from "@/lib/portal/reports";
import { actionMembership, canRead, isStaff } from "@/lib/portal/policy";
import { clientQuoteRow } from "@/lib/portal/requests";
import { sourcePath } from "@/lib/sharepoint/files";
import { visibleSpaces } from "@/lib/portal/spaces";
import { visibleDocuments } from "@/lib/portal/visibility";

// Cover only the fields needed by cards, search, installation dates and the
// shared next-action policy. File metadata is limited to what the action policy needs.
const overviewFields = {
  name: 1, location: 1, archived: 1, companyId: 1, operatorId: 1, operatorApproval: 1,
  version: 1, payment: 1, paymentDetail: 1, order: 1, install: 1, "sheetQuoteRows.install": 1,
  "request.stage": 1, "request.sheetStatus": 1, "request.quoteReference": 1, "request.quoteReferences": 1,
  scopes: 1, "documents.id": 1, "documents.category": 1, "documents.historical": 1, "documents.hidden": 1,
};

/** Call after the portal grant check. The page and the refresh endpoint share the same redaction rules. */
export async function readProjects(actor: Actor, overview = false) {
  const c = await collections();
  const ids = actor.memberships.map(m => m.organizationId);
  const staff = isStaff(actor);
  const candidates = await c.projects
    .find(
      staff
        ? {}
        : {
            archived: false,
            $or: [{ companyId: { $in: ids } }, { operatorId: { $in: ids } }],
          },
    )
    .project<Project>(overview ? overviewFields : {})
    .sort({ name: 1 })
    .toArray();
  const projects = candidates.filter(project => canRead(actor, project));
  const orgIds = [...new Set([...ids, ...projects.flatMap(p => [p.companyId, p.operatorId])])];
  // The shell needs organization names and the editor needs active choices.
  // Only the People and Organizations views need members and invitations.
  const [organizations, pending] = await Promise.all([
    c.organizations.find(staff ? {} : { _id: { $in: orgIds } })
      .project<Organization>({ _id: 1, name: 1, type: 1, active: 1 }).sort({ name: 1 }).toArray(),
    pendingReports(c.events, projects.map(p => p._id)),
  ]);
  return {
    actor,
    // Sync bookkeeping is internal and can hold staff-only values such as quoted amounts.
    projects: projects.map(({ spaces, smartsheet, sheetQuoteRows, clientNotified, filesFolder, filesFolderAuto, filesSync, ...p }) => ({
      ...p,
      ...(pending.has(p._id) ? { pendingReport: true } : {}),
      ...(!staff ? {
        canApprove: Boolean(actionMembership(actor, p, true)),
        canReport: Boolean(actionMembership(actor, p)),
      } : {}),
      spaces: visibleSpaces(spaces, staff),
      ...(sheetQuoteRows ? { sheetQuoteRows: isStaff(actor) ? sheetQuoteRows : sheetQuoteRows.map(clientQuoteRow) } : {}),
      ...(isStaff(actor) && smartsheet?.details ? { smartsheetDetails: smartsheet.details } : {}),
      ...(staff && filesFolder ? { filesFolder } : {}),
      ...(staff && filesSync ? { filesSync } : {}),
      request: p.request ? (staff ? p.request : (({ quotedAmount, internalNotes, notes, ...request }) => request)(p.request)) : undefined,
      // Where a file came from and where its bytes are kept stay on the server; files open through /api/portal/documents.
      // Documents SBD has hidden are left out for clients entirely.
      documents: visibleDocuments(p.documents, staff).map(({ url, storageId, contentHash, sourceKey, sourceItemId, ...d }) => {
        let sourceLocation: string | undefined;
        if (staff) { try { sourceLocation = sourcePath(url); } catch { /* Legacy portal file, not a SharePoint source. */ } }
        return { ...d, ...(sourceLocation ? { sourceLocation } : {}) };
      }),
    })),
    organizations,
  };
}
