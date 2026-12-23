import { collections } from "@/lib/portal/db";
import { failure, json, requirePortalActor } from "@/lib/portal/server";
import { canRead, isStaff } from "@/lib/portal/policy";
import { clientQuoteRow } from "@/lib/portal/requests";
import { projectInvoices } from "@/lib/quickbooks/sync";
import { sourcePath } from "@/lib/sharepoint/files";
import { visibleSpaces } from "@/lib/portal/spaces";
import { sheetSource } from "@/lib/smartsheet/sources";
import { visibleDocuments } from "@/lib/portal/visibility";
export const dynamic = "force-dynamic";
export async function GET() {
  try {
    const actor = await requirePortalActor(),
      c = await collections(),
      ids = actor.memberships.map((m) => m.organizationId);
    const candidates = await c.projects
      .find(
        isStaff(actor)
          ? {}
          : {
              archived: false,
              $or: [{ companyId: { $in: ids } }, { operatorId: { $in: ids } }],
            },
      )
      .sort({ name: 1 })
      .toArray();
    const projects = candidates.filter(project => canRead(actor, project));
    const orgIds = [
      ...new Set(projects.flatMap((p) => [p.companyId, p.operatorId])),
    ];
    const organizations = await c.organizations
      .find({ _id: { $in: orgIds } })
      .project({ _id: 1, name: 1, type: 1 })
      .toArray();
    const invoices = isStaff(actor) ? await projectInvoices() : new Map();
    const orgName = (id: string) => organizations.find((org) => org._id === id)?.name ?? null;
    return json({
      actor,
      // Sync bookkeeping is internal and can hold staff-only values such as quoted amounts.
      projects: projects.map(({ spaces, smartsheet, sheetQuoteRows, clientNotified, quickbooks, filesFolder, filesFolderAuto, filesSync, filesDecidedAt, ...p }) => ({
        ...p,
        spaces: visibleSpaces(spaces, isStaff(actor)),
        ...(sheetQuoteRows ? { sheetQuoteRows: isStaff(actor) ? sheetQuoteRows : sheetQuoteRows.map(clientQuoteRow) } : {}),
        ...(isStaff(actor) && smartsheet?.details ? { smartsheetDetails: smartsheet.details } : {}),
        ...(isStaff(actor) && invoices.has(p._id) ? { invoices: invoices.get(p._id) } : {}),
        ...(isStaff(actor) && smartsheet ? { sheetSource: sheetSource({ ...p, smartsheet, filesFolder }, orgName) } : {}),
        ...(isStaff(actor) && filesFolder ? { filesFolder } : {}),
        ...(isStaff(actor) && filesSync ? { filesSync: { at: filesSync.at, added: filesSync.added, more: filesSync.more, error: filesSync.error, waiting: filesSync.waiting || 0 } } : {}),
        request: p.request ? (isStaff(actor) ? p.request : (({ quotedAmount, internalNotes, notes, ...request }) => request)(p.request)) : undefined,
        // Where a file came from and where its bytes are kept stay on the server; files open through /api/portal/documents.
        // Documents SBD has hidden are left out for clients entirely.
        documents: visibleDocuments(p.documents, isStaff(actor)).map(({ url, storageId, contentHash, sourceKey, sourceItemId, sourceETag, removed, sharepointPending, ...d }) => {
          let sourceLocation: string | undefined;
          if (isStaff(actor)) { try { sourceLocation = sourcePath(url); } catch { /* Legacy portal file, not a SharePoint source. */ } }
          return { ...d, ...(sourceLocation ? { sourceLocation } : {}), ...(isStaff(actor) ? { removed, sharepointPending } : {}) };
        }),
      })),
      organizations,
    });
  } catch (error) {
    return failure(error);
  }
}
