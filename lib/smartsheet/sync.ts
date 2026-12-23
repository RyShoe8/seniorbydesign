import { randomUUID } from "crypto";
import { collections, transaction } from "../portal/db";
import { PortalError } from "../portal/policy";
import { accountOrigin } from "../portal/origins";
import type { Organization, Project, SheetQuoteRow } from "../portal/types";
import { announceProject, baselineProjects } from "../portal/client-updates";
import { leftoverProjects } from "../portal/leftovers";
import { portalCoverage, type CoverageProject } from "../portal/coverage";
import {
  createSheetWebhook, enableWebhook, findSheetIdByPermalink, getSheet,
  smartsheetConfigured, updateRowCells, type Sheet,
} from "./client";
import { sheetWritesEnabled } from "./writes";
import {
  cellValue, columnReport, FIELD_MAP, findColumn, isSyncTicked, ownerName, quoteRow, quoteRowIssues, reconcile, rowDetails, rowPlace, stageFromStatus, statusKnown, SYNC_COLUMN,
  type CellWrite, type Difference, type MapContext,
} from "./mapping";

const SHEET_TOKEN = process.env.SMARTSHEET_SHEET_TOKEN || "wGcgj4qCC28cqc5RMJRvGw2gm6Rjq3X8w76vWQP1";

interface SyncState {
  _id: "state";
  sheetId?: number;
  webhookId?: number;
  sharedSecret?: string;
  lastSyncAt?: Date;
  lastError?: string;
  issues?: { rowId: number; project: string; messages: string[] }[];
}
export interface PlannedChange {
  project: string; rowId: number | null; rowNumber?: number;
  action: "create" | "update" | "link" | "unlink" | "quote";
  portal: string[]; sheetCells: number; issues: string[];
  /** Portal and sheet disagree here, and the sync leaves both alone. */
  differences: Difference[];
  /** Linked or attached before this run, with nothing to copy either way. */
  current: boolean;
  /** The saved row number or link is out of date; a sync refreshes it. */
  moved: boolean;
  /** Linked, but Portal Visible is unticked, so clients cannot see the project. */
  hidden: boolean;
}
/** A ticked row that could not join the portal, and the columns it needs. */
export interface SkippedRow { rowId: number; rowNumber?: number; project: string; missing: string[] }

async function stateCollection() {
  const { db } = await collections();
  return db.collection<SyncState>("portalSmartsheet");
}
export async function readState() {
  return (await (await stateCollection()).findOne({ _id: "state" })) || ({ _id: "state" } as SyncState);
}
async function saveState(fields: Partial<SyncState>) {
  await (await stateCollection()).updateOne({ _id: "state" }, { $set: fields }, { upsert: true });
}
async function resolveSheetId() {
  const configured = Number(process.env.SMARTSHEET_SHEET_ID);
  if (configured) return configured;
  const state = await readState();
  if (state.sheetId) return state.sheetId;
  const id = await findSheetIdByPermalink(SHEET_TOKEN);
  if (!id) throw new PortalError("The connected Smartsheet account cannot see this sheet", 404);
  await saveState({ sheetId: id });
  return id;
}
const key = (value: unknown) => String(value ?? "").trim().toLowerCase();
/** "ReNew REIT" and "RenewREIT" are the same company. */
const orgKey = (name: unknown) => key(ownerName(String(name ?? ""))).replace(/[^a-z0-9]/g, "");
const orgSlug = (name: string) => key(name).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "unnamed";

/**
 * Finds how the sheet writes an organization, such as "013-ReNew REIT" for "RenewREIT": first among the column's
 * choices, then among the names already used on its rows, taking the most used.
 */
function ownerGroups(sheet: Pick<Sheet, "columns" | "rows">) {
  const column = findColumn(sheet.columns, ["Owner Group"]);
  const used = new Map<string, number>();
  for (const row of sheet.rows) {
    const value = String(cellValue(row, column) ?? "").trim();
    if (value) used.set(value, (used.get(value) || 0) + 1);
  }
  const byUse = [...used].sort((a, b) => b[1] - a[1]).map(([value]) => value);
  return (name: string) => {
    if (!orgKey(name)) return null;
    // A column with a fixed list of choices takes only those.
    const named = (column?.options?.length ? column.options : byUse).filter((value) => orgKey(value) === orgKey(name));
    return named.find((value) => used.has(value)) ?? named[0] ?? null;
  };
}

/** Owner Groups new to the portal get an organization, created only when a project using them is saved. */
function mapContext(organizations: Organization[], ownerGroup: MapContext["ownerGroup"]) {
  const pending = new Map<string, Organization>();
  const ctx: MapContext = {
    ownerGroup,
    orgName: (id) => organizations.find((org) => org._id === id)?.name ?? pending.get(id)?.name ?? null,
    orgId: (name, type) => {
      const match = organizations.find((org) => org.active && org.type === type && orgKey(org.name) === orgKey(name));
      if (match) return match._id;
      const slug = orgSlug(name), id = `${type}:${slug}`;
      if (!pending.has(id)) pending.set(id, { _id: id, type, slug, name, active: true, version: 1, createdAt: new Date() });
      return id;
    },
  };
  return { ctx, pending };
}
function blankProject(): Project {
  const id = randomUUID();
  return {
    _id: id, sourceId: id, companyId: "", operatorId: "", name: "", location: "", address: "", summary: "",
    scopes: [], documents: [], payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null,
    version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date(),
  };
}
async function storeProject(project: Project, before: Project | null, note: string, newOrgs: Organization[]) {
  const c = await collections();
  await transaction(async (session) => {
    for (const org of newOrgs) {
      if (![project.companyId, project.operatorId].includes(org._id)) continue;
      await c.organizations.updateOne({ _id: org._id }, { $setOnInsert: org }, { upsert: true, session });
    }
    if (before) {
      const next = { ...project, version: before.version + 1, updatedAt: new Date(), workflowTouched: project.request ? true : project.workflowTouched };
      const saved = await c.projects.replaceOne({ _id: before._id, version: before.version }, next, { session });
      if (!saved.matchedCount) throw new PortalError("Project changed during sync; it will be retried", 409);
    } else await c.projects.insertOne(project, { session });
    await c.events.insertOne({
      _id: randomUUID(), projectId: project._id, action: "smartsheet-sync", actorId: "smartsheet", email: "Smartsheet",
      at: new Date(), note, before: before && { request: before.request, payment: before.payment, order: before.order, install: before.install }, after: { request: project.request, payment: project.payment, order: project.order, install: project.install },
    }, { session });
  });
}

/**
 * Brings portal and sheet together, reading every row. With `dryRun`, nothing is
 * stored anywhere and the plan is returned for review. Rows join the portal when
 * Portal Visible is ticked. A row removed from the sheet only unlinks its project;
 * rows are never added to or removed from the sheet.
 */
export async function syncSheet({ dryRun = false }: { dryRun?: boolean } = {}) {
  const sheetId = await resolveSheetId();
  const sheet = await getSheet(sheetId);
  const c = await collections();
  const projects = await c.projects.find({}).toArray();
  const { ctx, pending } = mapContext(await c.organizations.find({}).toArray(), ownerGroups(sheet));
  const writesEnabled = await sheetWritesEnabled();
  const writes = !dryRun && writesEnabled;
  const byRow = new Map(projects.filter((p) => p.smartsheet).map((p) => [p.smartsheet!.rowId, p]));
  const syncColumn = findColumn(sheet.columns, SYNC_COLUMN);
  const nameColumn = findColumn(sheet.columns, ["Community Name"]);
  const ownerColumn = findColumn(sheet.columns, ["Owner Group"]);
  const quoteColumn = findColumn(sheet.columns, ["Quote No"]);
  const statusColumn = findColumn(sheet.columns, ["Status"]);
  const plan: PlannedChange[] = [];
  const skipped: SkippedRow[] = [];
  const updates: { id: number; cells: CellWrite[] }[] = [];
  const confirmations: (() => Promise<unknown>)[] = [];
  const quoteRows = new Map<string, SheetQuoteRow[]>();

  for (const row of sheet.rows) {
    const ticked = isSyncTicked(cellValue(row, syncColumn));
    const linked = byRow.get(row.id) ?? null;
    // Rows wait until someone ticks Portal Visible. Section headings and totals have no owner, so they never join.
    if (!linked && !ticked) continue;
    if (!linked && (!cellValue(row, ownerColumn) || !cellValue(row, nameColumn))) {
      skipped.push({
        rowId: row.id, rowNumber: row.rowNumber, project: String(cellValue(row, nameColumn) ?? ""),
        missing: [...(cellValue(row, ownerColumn) ? [] : ["Owner Group"]), ...(cellValue(row, nameColumn) ? [] : ["Community Name"])],
      });
      continue;
    }
    const status = String(cellValue(row, statusColumn) ?? "");
    let existing = linked;
    if (!existing) {
      // Several jobs can share a community, so link only an unambiguous match.
      const name = key(cellValue(row, nameColumn)), owner = orgKey(cellValue(row, ownerColumn));
      const candidates = projects.filter((p) => !p.smartsheet && key(p.name) === name && orgKey(ctx.orgName(p.companyId)) === owner);
      existing = candidates.length === 1 ? candidates[0] : null;
      // A quote already in the portal belongs to that project and its approvals, so the row attaches to it
      // for reference. The project's own fields, approvals and documents are left alone.
      const quote = key(cellValue(row, quoteColumn));
      const holder = !existing && quote ? projects.find((p) => p.scopes.some((scope) => key(scope.quote) === quote)) : null;
      if (holder) {
        const rows = quoteRows.get(holder._id) || [];
        const next = quoteRow(row, sheet.columns, quote);
        rows.push(next);
        quoteRows.set(holder._id, rows);
        const issues = quoteRowIssues(row, sheet.columns);
        if (!statusKnown(status)) issues.push(`Status "${status}" is shown as written, but the portal does not know what it means yet`);
        const saved = holder.sheetQuoteRows?.find((candidate) => candidate.rowId === row.id);
        plan.push({
          project: String(cellValue(row, nameColumn)), rowId: row.id, rowNumber: row.rowNumber, action: "quote", portal: [`Quote ${quote} on ${holder.name}`], sheetCells: 0, issues, differences: [],
          current: Boolean(saved) && JSON.stringify({ ...saved, rowNumber: 0, rowUrl: "" }) === JSON.stringify({ ...saved, ...next, rowNumber: 0, rowUrl: "" }),
          hidden: false,
          moved: Boolean(saved) && (saved!.rowNumber !== next.rowNumber || saved!.rowUrl !== next.rowUrl),
        });
        continue;
      }
    }
    const firstTime = !linked;
    const merged = reconcile({ project: existing ?? blankProject(), snapshot: existing?.smartsheet?.snapshot, row, columns: sheet.columns, ctx, ingest: firstTime });
    if (!statusKnown(status)) merged.issues.push(`Status "${status}" is shown as written, but the portal does not know what it means yet, so progress and payment stay as they were`);
    const label = merged.project.name || `Row ${row.id}`;
    const place = rowPlace(row);
    plan.push({
      project: label, rowId: row.id, rowNumber: row.rowNumber, action: !existing ? "create" : firstTime ? "link" : "update", portal: merged.changed, sheetCells: merged.cells.length, issues: merged.issues, differences: merged.differences,
      current: !firstTime && !merged.changed.length && !merged.cells.length,
      hidden: !ticked,
      moved: Boolean(linked) && (linked!.smartsheet!.rowNumber !== place.rowNumber || linked!.smartsheet!.rowUrl !== place.rowUrl),
    });
    if (dryRun) continue;
    if (!existing && (!merged.project.name || !merged.project.companyId || !merged.project.operatorId)) continue;
    const details = rowDetails(row, sheet.columns);
    const link = { rowId: row.id, ...place, snapshot: merged.snapshot, details, syncedAt: new Date() };
    merged.project.smartsheet = link;
    try {
      if (merged.changed.length || firstTime) {
        await storeProject(merged.project, existing, `Updated from Smartsheet: ${merged.changed.join(", ") || "linked to row"}`, [...pending.values()]);
        await announceProject(merged.project._id);
      }
      else if (JSON.stringify([existing!.smartsheet?.snapshot, existing!.smartsheet?.details, existing!.smartsheet?.rowNumber, existing!.smartsheet?.rowUrl]) !== JSON.stringify([merged.snapshot, details, link.rowNumber, link.rowUrl]))
        await c.projects.updateOne({ _id: existing!._id }, { $set: { smartsheet: link } });
    } catch (error) {
      plan[plan.length - 1].issues.push(error instanceof PortalError ? error.message : "Could not save this project");
      continue;
    }
    if (writes && merged.cells.length) {
      updates.push({ id: row.id, cells: merged.cells });
      confirmations.push(() => c.projects.updateOne({ _id: merged.project._id, "smartsheet.rowId": row.id, "smartsheet.snapshot": merged.snapshot }, { $set: { "smartsheet.snapshot": { ...merged.snapshot, ...merged.pushed } } }));
    }
  }
  const present = new Set(sheet.rows.map((row) => row.id));
  for (const project of projects) {
    if (!project.smartsheet || present.has(project.smartsheet.rowId)) continue;
    plan.push({ project: project.name, rowId: project.smartsheet.rowId, action: "unlink", portal: [], sheetCells: 0, issues: [], differences: [], current: false, moved: false, hidden: false });
    if (!dryRun) await c.projects.updateOne({ _id: project._id }, { $unset: { smartsheet: "" } });
  }
  const result = { plan, skipped, missingColumns: columnReport(sheet.columns).fields.filter((field) => !field.column).map((field) => field.label), applied: !dryRun, writesEnabled };
  if (dryRun) return result;
  await baselineProjects(projects);
  // Rebuilt each time, so an unticked or removed row drops off. Not a project edit, so the version stays put.
  for (const project of projects) {
    const next = quoteRows.get(project._id) || [];
    if (JSON.stringify(project.sheetQuoteRows || []) === JSON.stringify(next)) continue;
    await c.projects.updateOne({ _id: project._id }, next.length ? { $set: { sheetQuoteRows: next } } : { $unset: { sheetQuoteRows: "" } });
  }
  if (writes) {
    await updateRowCells(sheetId, updates);
    for (const confirm of confirmations) await confirm();
  }
  await saveState({
    lastSyncAt: new Date(), lastError: "",
    issues: plan.filter((entry) => entry.issues.length).map((entry) => ({ rowId: entry.rowId!, project: entry.project, messages: entry.issues })),
  });
  return result;
}

/** Whether the row's Owner Group names the project's organization after a push. */
export type OwnerGroupResult = "same" | "off" | "failed" | "no-choice" | "no-row";
/** Sends one linked project's portal edits to its row. Never fails the portal request that triggered it. */
export async function pushProjectSafely(projectId: string): Promise<OwnerGroupResult> {
  if (!smartsheetConfigured()) return "no-row";
  const c = await collections();
  try {
    const project = await c.projects.findOne({ _id: projectId });
    if (!project?.smartsheet) return "no-row";
    if (!(await sheetWritesEnabled())) return "off";
    const sheetId = await resolveSheetId();
    const sheet = await getSheet(sheetId, [project.smartsheet.rowId]);
    const organizations = await c.organizations.find({}).toArray();
    const ownerColumn = findColumn(sheet.columns, ["Owner Group"]);
    let ownerGroup = ownerGroups(sheet);
    const row = sheet.rows.find((candidate) => candidate.id === project.smartsheet!.rowId);
    if (!row) return "failed"; // A full sync decides whether the row really has gone.
    const owner = organizations.find((org) => org._id === project.companyId)?.name ?? "";
    // Without a list of choices, the other rows show how the sheet writes this organization.
    if (!ownerColumn?.options?.length && orgKey(cellValue(row, ownerColumn)) !== orgKey(owner)) ownerGroup = ownerGroups(await getSheet(sheetId));
    const { ctx, pending } = mapContext(organizations, ownerGroup);
    const merged = reconcile({ project, snapshot: project.smartsheet.snapshot, row, columns: sheet.columns, ctx });
    const link = { ...project.smartsheet, snapshot: merged.snapshot, syncedAt: new Date() };
    if (merged.changed.length) {
      merged.project.smartsheet = link;
      await storeProject(merged.project, project, `Updated from Smartsheet: ${merged.changed.join(", ")}`, [...pending.values()]);
      await announceProject(project._id);
    }
    if (merged.cells.length) await updateRowCells(sheetId, [{ id: row.id, cells: merged.cells }]);
    await c.projects.updateOne({ _id: project._id }, { $set: { smartsheet: { ...link, snapshot: { ...merged.snapshot, ...merged.pushed } } } });
    return orgKey(merged.pushed.company ?? cellValue(row, ownerColumn)) === orgKey(owner) ? "same" : "no-choice";
  } catch (error) {
    const message = error instanceof PortalError ? error.message : "Smartsheet update failed";
    await c.projects.updateOne({ _id: projectId, smartsheet: { $exists: true } }, { $set: { "smartsheet.lastError": message } }).catch(() => undefined);
    await saveState({ lastError: `${projectId}: ${message}` }).catch(() => undefined);
    return "failed";
  }
}

export async function sheetStatus() {
  const state = await readState();
  const c = await collections();
  // Only what the figures need: documents and sheet details can be large.
  const projects = await c.projects.find({}).project<CoverageProject>({
    name: 1, archived: 1, "smartsheet.rowId": 1, "smartsheet.snapshot.archived": 1, "sheetQuoteRows.rowId": 1, filesFolder: 1, filesSync: 1, "documents.sourceItemId": 1,
  }).toArray();
  const base = { coverage: portalCoverage(projects), leftovers: await leftoverProjects(), configured: smartsheetConfigured(), writesEnabled: await sheetWritesEnabled(), webhookActive: Boolean(state.webhookId), lastSyncAt: state.lastSyncAt ?? null, lastError: state.lastError || "", issues: state.issues || [] };
  if (!base.configured) return { ...base, sheet: null, report: null };
  const sheet = await getSheet(await resolveSheetId());
  const syncColumn = findColumn(sheet.columns, SYNC_COLUMN);
  const ticked = new Set(sheet.rows.filter((row) => isSyncTicked(cellValue(row, syncColumn))).map((row) => row.id));
  const linked = new Set(projects.flatMap((project) => [...(project.smartsheet ? [project.smartsheet.rowId] : []), ...(project.sheetQuoteRows || []).map((row) => row.rowId)]));
  return {
    ...base,
    sheet: { name: sheet.name, rows: ticked.size },
    linked: [...ticked].filter((id) => linked.has(id)).length,
    // Still linked and kept up to date, but hidden from clients because the tick was removed.
    unticked: sheet.rows.filter((row) => linked.has(row.id) && !ticked.has(row.id)).length,
    untickedNames: projects.filter((project) => project.smartsheet && project.smartsheet.snapshot?.archived === true && !project.sheetQuoteRows?.length).map((project) => project.name).sort(),
    report: columnReport(sheet.columns),
    statusChoices: [...new Set([
      ...(findColumn(sheet.columns, ["Status"])?.options || []),
      ...sheet.rows.filter(row => isSyncTicked(cellValue(row, syncColumn))).map(row => String(cellValue(row, findColumn(sheet.columns, ["Status"])) || "")),
    ])].filter(Boolean).map(value => ({ value, stage: stageFromStatus(value), known: statusKnown(value) })),
  };
}
export async function connectWebhook() {
  const origin = accountOrigin("staff");
  if (!origin?.startsWith("https://")) throw new PortalError("A public HTTPS site address is required for live updates", 409);
  const sheetId = await resolveSheetId();
  const webhook = await createSheetWebhook(sheetId, new URL("/api/smartsheet/webhook", origin).href);
  // Saved first: enabling triggers a verification callback that checks this id.
  await saveState({ webhookId: webhook.id, sharedSecret: webhook.sharedSecret });
  await enableWebhook(webhook.id);
}
