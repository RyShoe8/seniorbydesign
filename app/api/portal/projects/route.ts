import { type Project } from "@/lib/portal/types";
import { projectState, projectTitle } from "@/lib/portal/names";
import { collections } from "@/lib/portal/db";
import { failure, json, requirePortalActor } from "@/lib/portal/server";
import { canRead, isStaff } from "@/lib/portal/policy";
import { clientQuoteRow, clientReports, paymentReceived } from "@/lib/portal/requests";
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
    // Client messages SBD has not answered yet. A payment message is settled once the payment is recorded.
    const reports = new Map<string, string[]>();
    if (isStaff(actor)) {
      const open = c.events.find({ action: { $in: clientReports }, resolution: { $exists: false } }, { projection: { projectId: 1, action: 1 } });
      for await (const { projectId, action } of open) reports.set(projectId, [...(reports.get(projectId) || []), action]);
    }
    const openReports = (p: Project) => [...new Set(reports.get(p._id))].filter((action) => action !== "report-payment" || !paymentReceived(p));
    const orgName = (id: string) => organizations.find((org) => org._id === id)?.name ?? null;
    const shownName = (p: Pick<Project, "name" | "location" | "companyId">) => ({ title: projectTitle(p, orgName(p.companyId) ?? ""), state: projectState(p) });
    return json({
      actor,
      // Sync bookkeeping is internal and can hold staff-only values such as quoted amounts.
      projects: projects.map(({ spaces, smartsheet, sheetQuoteRows, clientNotified, quickbooks, filesFolder, filesFolderAuto, filesSync, filesDecidedAt, milestones, ...p }) => ({
        ...p,
        ...shownName(p),
        // Bills of lading are SBD's own paperwork.
        ...(milestones ? { milestones: isStaff(actor) ? milestones : (({ bolFinal, ...shown }) => shown)(milestones) } : {}),
        spaces: visibleSpaces(spaces, isStaff(actor)),
        ...(sheetQuoteRows ? { sheetQuoteRows: sheetQuoteRows.map((row) => ({ ...(isStaff(actor) ? row : clientQuoteRow(row)), title: projectTitle({ name: row.name, location: p.location }, orgName(p.companyId) ?? "") })) } : {}),
        ...(isStaff(actor) && smartsheet?.details ? { smartsheetDetails: smartsheet.details } : {}),
        ...(isStaff(actor) && invoices.has(p._id) ? { invoices: invoices.get(p._id) } : {}),
        ...(isStaff(actor) && smartsheet ? { sheetSource: sheetSource({ ...p, milestones, smartsheet, filesFolder }, orgName) } : {}),
        ...(isStaff(actor) && openReports(p as Project).length ? { openReports: openReports(p as Project) } : {}),
        ...(isStaff(actor) && filesFolder ? { filesFolder } : {}),
        ...(isStaff(actor) && filesSync ? { filesSync: { at: filesSync.at, added: filesSync.added, more: filesSync.more, error: filesSync.error, waiting: filesSync.waiting || 0, shared: filesSync.shared === true } } : {}),
        request: p.request ? (isStaff(actor) ? p.request : (({ quotedAmount, internalNotes, notes, ...request }) => request)(p.request)) : undefined,
        // Where a file came from and where its bytes are kept stay on the server; files open through /api/portal/documents.
        // Documents SBD has hidden are left out for clients entirely.
        documents: visibleDocuments(p.documents, isStaff(actor)).map(({ url, storageId, contentHash, sourceKey, sourceItemId, sourceETag, removed, hiddenBefore, sharepointPending, ...d }) => {
          let sourceLocation: string | undefined;
          if (isStaff(actor)) { try { sourceLocation = sourcePath(url); } catch { /* Legacy portal file, not a SharePoint source. */ } }
          return { ...d, ...(sourceLocation ? { sourceLocation } : {}), ...(isStaff(actor) ? { removed, sharepointPending } : {}) };
        }),
      })).sort((a, b) => a.title.localeCompare(b.title)),
      organizations,
    });
  } catch (error) {
    return failure(error);
  }
}
