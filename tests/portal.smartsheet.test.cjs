const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) =>
  module._compile(
    ts.transpileModule(fs.readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    }).outputText,
    filename,
  );
const { reconcile, stageFromStatus, statusKnown, columnReport, FIELD_MAP, isSyncTicked, ownerName, rowDetails } = require("../lib/smartsheet/mapping.ts");
const { safeCells } = require("../lib/smartsheet/client.ts");
const { projectPhases } = require("../lib/portal/requests.ts");
const { accountOrigin, sameSiteRequest } = require("../lib/portal/origins.ts");

// The 63 column titles on the live "Active Projects" sheet.
const TITLES = ["Weeks Until", "Owner Group", "Project No", "Purchase Order", "Project Type", "Quote No", "BOL Complete Date", "SBD install week", "Community Name", "Assigned to", "Portal Visible", "Support/ Install", "Status", "Install Team", "Notes", "Status Prep Notes", "Estimated budget", "Approved Budget", "Design Fee", "Date Requested", "Date Approved", "Client Contact", "Portal Summary", "Address", "City", "State", "Sales Tax %", "Cust Del Date Notified", "Build Sq Footage", "Contract Notes", "FFE Contract Executed", "Design Contract Executed", "Start Date", "Project Phase", "Cost Per Sf Footage", "Est C/O Date", "Architect", "Xmas", "Region", "Break Ground Date", "BOL Start Date", "Mkt Welcome Ctr. Install", "Models", "Common Area Sg Footage", "Schedule Moving Truck", "Schedule Temps", "Contact", "Construction", "Project Start Date", "Schematic Docs Available", "Design Devlpt Docs Available", "Permit Set Deadline", "Construction Docs Deadline", "# of Rooms", "TTL Units", "AL Units", "IL Units", "MC Beds", "Cottage Units", "SNF Units", "Beds", "Revit Year", "Due Date"];
const columns = TITLES.map((title, index) => ({ id: index + 1, title, type: title === "Assigned to" ? "CONTACT_LIST" : undefined }));
const id = (title) => columns.find((column) => column.title === title).id;
const row = (values) => ({ id: 500, cells: Object.entries(values).map(([title, value]) => ({ columnId: id(title), value, displayValue: value === true || value === false ? undefined : String(value) })) });
const ctx = {
  orgName: (orgId) => ({ "company:experience-senior-living": "Experience Senior Living", "operator:experience-senior-living": "Experience Senior Living" })[orgId] || null,
  orgId: (name, type) => `${type}:${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
};
const sheetRow = (changes = {}) => row({ "Owner Group": "002-Experience Senior Living", "Community Name": "ESL - Longmont", "Portal Visible": true, Status: "Quoting", "Project Phase": "4. Design Dev", Notes: "internal comment", "Project Type": "Remodel", ...changes });
const ingested = () => reconcile({ project: { _id: "p", sourceId: "p", name: "", companyId: "", operatorId: "", location: "", address: "", summary: "", scopes: [], documents: [], payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date() }, row: sheetRow({ City: "Longmont", State: "CO", "SBD install week": "2026-12-16", "Portal Summary": "Finish board", "Quote No": 616, "Approved Budget": 30000 }), columns, ctx, ingest: true });

test("every mapped field finds its column on the real sheet; the rest are staff reference only", () => {
  const report = columnReport(columns);
  assert.deepEqual(report.fields.filter((field) => !field.column).map((field) => field.key), ["request.summary", "filesFolder", "request.clientNotes"]);
  assert.equal(report.reference.length + new Set(FIELD_MAP.flatMap((field) => field.columns).filter((title) => TITLES.includes(title))).size, 63);
  assert.ok(report.reference.includes("Purchase Order"));
  assert.ok(!report.reference.includes("Notes"));
});
test("ticking Portal Visible ingests the row's fields, stripped of the owner code", () => {
  const { project, issues, cells } = ingested();
  assert.deepEqual(issues, []);
  assert.deepEqual(cells, []);
  assert.equal(project.name, "ESL - Longmont");
  assert.equal(ownerName("002-Experience Senior Living"), "Experience Senior Living");
  assert.equal(project.companyId, "company:experience-senior-living");
  assert.equal(project.operatorId, "operator:experience-senior-living");
  assert.equal(project.location, "Longmont, CO");
  assert.equal(project.install, "2026-12-16");
  assert.equal(project.summary, "Finish board");
  assert.equal(project.request.projectPhase, "4. Design Dev");
  assert.equal(project.request.stage, "Quote in Progress");
  assert.equal(project.request.quoteReference, "616");
  assert.equal(project.request.quotedAmount, 30000);
  assert.equal(project.request.internalNotes, "internal comment");
  assert.equal(project.archived, false);
});
test("a repeat sync with nothing changed does nothing, so webhooks cannot loop", () => {
  const first = ingested();
  const again = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ City: "Longmont", State: "CO", "SBD install week": "2026-12-16", "Portal Summary": "Finish board", "Quote No": 616, "Approved Budget": 30000 }), columns, ctx });
  assert.deepEqual([again.changed, again.cells, again.issues], [[], [], []]);
});
const after = (project) => ({ City: "Longmont", State: "CO", "SBD install week": "2026-12-16", "Portal Summary": project ?? "Finish board", "Quote No": 616, "Approved Budget": 30000 });
test("Project Phase syncs both ways, word for word, and unknown phases are reported", () => {
  const first = ingested();
  assert.equal(projectPhases.length, 10);
  const fromSheet = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ ...after(), "Project Phase": "8. Procurement" }), columns, ctx });
  assert.equal(fromSheet.project.request.projectPhase, "8. Procurement");
  const edited = structuredClone(first.project);
  edited.request.projectPhase = "5. Contract Doc";
  const fromPortal = reconcile({ project: edited, snapshot: first.snapshot, row: sheetRow(after()), columns, ctx });
  assert.deepEqual(fromPortal.cells, [{ columnId: id("Project Phase"), value: "5. Contract Doc", strict: false }]);
  const bad = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ ...after(), "Project Phase": "Nope" }), columns, ctx });
  assert.match(bad.issues[0], /not one of the sheet's phases/);
  assert.equal(bad.project.request.projectPhase, "4. Design Dev");
});
test("Status updates the portal but is never written, because it drives sheet automations", () => {
  assert.equal(stageFromStatus("NTQ - Need to Quote"), "Scoping");
  assert.equal(stageFromStatus("Invoiced / NP"), "Awaiting Deposit");
  assert.equal(stageFromStatus("RUSH"), null);
  const first = ingested();
  const paid = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ ...after(), Status: "Paid" }), columns, ctx });
  assert.equal(paid.project.request.stage, "Awaiting Deposit"); // Ordering starts when SBD releases the project.
  assert.equal(paid.project.payment, "Paid");
  assert.equal(paid.project.request.sheetStatus, "Paid");
  const edited = structuredClone(first.project);
  edited.request.stage = "Installed";
  edited.request.sheetStatus = "Installed";
  const pushed = reconcile({ project: edited, snapshot: first.snapshot, row: sheetRow(after()), columns, ctx });
  assert.deepEqual(pushed.cells, []);
  assert.equal(pushed.project.request.stage, "Installed");
  const rush = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ ...after(), Status: "RUSH" }), columns, ctx });
  assert.equal(rush.project.request.stage, "Quote in Progress");
});
test("unticking Portal Visible hides the project; the sync never writes that cell", () => {
  const first = ingested();
  const hidden = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ ...after(), "Portal Visible": false }), columns, ctx });
  assert.equal(hidden.project.archived, true);
  assert.equal(hidden.cells.some((cell) => cell.columnId === id("Portal Visible")), false);
  const back = reconcile({ project: hidden.project, snapshot: hidden.snapshot, row: sheetRow(after()), columns, ctx });
  assert.equal(back.project.archived, false);
});
test("no data loss: a portal blank never clears a cell", () => {
  const first = ingested();
  const edited = structuredClone(first.project);
  edited.summary = "";
  edited.install = null;
  const result = reconcile({ project: edited, snapshot: first.snapshot, row: sheetRow(after()), columns, ctx });
  assert.deepEqual(result.cells, []);
});
test("no data loss: first link keeps sheet values and only fills empty cells", () => {
  const existing = { ...ingested().project, name: "Portal Name", summary: "Portal summary" };
  const result = reconcile({ project: existing, row: sheetRow({ "SBD install week": "2026-12-16" }), columns, ctx, ingest: true });
  assert.equal(result.project.name, "ESL - Longmont");
  assert.deepEqual(result.cells.map((cell) => cell.columnId).sort(), [id("Portal Summary"), id("Quote No"), id("Approved Budget")].sort());
});
test("no data loss: edited on both sides keeps the sheet's value and reports it", () => {
  const first = ingested();
  const edited = structuredClone(first.project);
  edited.request.projectPhase = "5. Contract Doc";
  const result = reconcile({ project: edited, snapshot: first.snapshot, row: sheetRow({ ...after(), "Project Phase": "8. Procurement" }), columns, ctx });
  assert.deepEqual(result.cells, []);
  assert.equal(result.project.request.projectPhase, "8. Procurement");
  assert.match(result.issues[0], /edited in both places/);
});
test("no data loss: formula cells and pull-only columns are never written", () => {
  const first = ingested();
  const edited = structuredClone(first.project);
  edited.install = "2027-03-01";
  edited.location = "Elsewhere";
  edited.request.internalNotes = "changed";
  const sheet = sheetRow(after());
  sheet.cells.find((cell) => cell.columnId === id("SBD install week")).formula = "=WEEK()";
  assert.deepEqual(reconcile({ project: edited, snapshot: first.snapshot, row: sheet, columns, ctx }).cells, []);
});
test("the Smartsheet client can only update existing cells: no deletes, no new rows or columns", () => {
  assert.deepEqual(safeCells([{ columnId: 1, value: "", strict: false }, { columnId: 2, value: false, strict: false }, { columnId: 3, value: null, strict: false }]), [{ columnId: 2, value: false, strict: false }]);
  const source = fs.readFileSync(path.join(__dirname, "../lib/smartsheet/client.ts"), "utf8");
  assert.doesNotMatch(source, /method:\s*["']DELETE["']/);
  assert.doesNotMatch(source, /export (async )?function \w*(delete|remove|addRow|addColumn)/i);
  assert.doesNotMatch(source, /\/columns`/);
  const writers = source.match(/`\/sheets\/\$\{sheetId\}\/rows`, \{ method: "(\w+)"/g);
  assert.deepEqual(writers, ['`/sheets/${sheetId}/rows`, { method: "PUT"']);
});
test("internal notes and sheet status never reach client accounts", () => {
  const route = fs.readFileSync(path.join(__dirname, "../app/api/portal/projects/route.ts"), "utf8");
  assert.match(route, /quotedAmount, internalNotes, notes, \.\.\.request/);
  assert.match(route, /isStaff\(actor\) && smartsheet\?\.details/);
  assert.match(route, /isStaff\(actor\) \? row : clientQuoteRow\(row\)/);
});
test("row details list what people see on the row, for staff lookup", () => {
  const details = rowDetails(row({ "Purchase Order": "24, 3021", Architect: "Lantz", "Portal Visible": true, Xmas: "" }), columns);
  assert.deepEqual(details, { "Purchase Order": "24, 3021", Architect: "Lantz", "Portal Visible": "Yes" });
});
test("section headings and totals are not project rows", () => {
  assert.equal(isSyncTicked(null), false);
  assert.equal(isSyncTicked(false), false);
  assert.equal(isSyncTicked(true), true);
  const source = fs.readFileSync(path.join(__dirname, "../lib/smartsheet/sync.ts"), "utf8");
  assert.match(source, /if \(!linked && !ticked\) continue;/);
  assert.match(source, /if \(!linked && \(!cellValue\(row, ownerColumn\) \|\| !cellValue\(row, nameColumn\)\)\) \{\s+skipped\.push/);
});
test("invite links resolve an origin for staff and client, even with no settings in production", () => {
  assert.equal(accountOrigin("staff", { VERCEL_ENV: "production" }), "https://seniorbydesign.com");
  assert.equal(accountOrigin("client", { VERCEL_ENV: "production" }), "https://clients.seniorbydesign.com");
  assert.equal(accountOrigin("staff", { SBD_ADMIN_ORIGIN: "https://a.example.com/x", NEXTAUTH_URL: "https://b.example.com" }), "https://a.example.com");
  assert.equal(accountOrigin("client", { SBD_PORTAL_ORIGIN: "clients.example.com" }), "https://clients.example.com");
  assert.equal(accountOrigin("client", { SBD_PORTAL_ORIGIN: "not a url", NEXTAUTH_URL: "https://b.example.com" }), "https://b.example.com");
  assert.equal(accountOrigin("staff", { VERCEL_ENV: "preview", VERCEL_URL: "sbd-abc.vercel.app" }), "https://sbd-abc.vercel.app");
  assert.equal(accountOrigin("staff", {}), null);
});
test("same-site check accepts proxied hosts and refuses other sites", () => {
  const headers = (values) => ({ get: (name) => values[name] ?? null });
  assert.equal(sameSiteRequest("https://a.com", "https://a.com/x", headers({})), true);
  assert.equal(sameSiteRequest("https://a.com", "http://internal:3000/x", headers({ "x-forwarded-host": "a.com" })), true);
  assert.equal(sameSiteRequest("https://evil.com", "https://a.com/x", headers({ host: "a.com" })), false);
  assert.equal(sameSiteRequest(null, "https://a.com/x", headers({ host: "a.com" })), false);
});

test("a Client Notes column, once added to the sheet, reaches the client-facing field", () => {
  const withNotes = [...columns, { id: 900, title: "Client Notes" }];
  const noteRow = sheetRow();
  noteRow.cells.push({ columnId: 900, value: "Fabric samples ship Friday.", displayValue: "Fabric samples ship Friday." });
  const base = { _id: "p", sourceId: "p", name: "", companyId: "", operatorId: "", location: "", address: "", summary: "", scopes: [], documents: [], payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date() };
  const { project, cells } = reconcile({ project: base, row: noteRow, columns: withNotes, ctx, ingest: true });
  assert.equal(project.request.clientNotes, "Fabric samples ship Friday.");
  assert.notEqual(project.request.internalNotes, "Fabric samples ship Friday.");
  assert.deepEqual(cells, []);
});
test("a Status the portal has not been told about is recognised as new", () => {
  for (const known of ["Quoting", "Paid", "Active", "RUSH", "On Hold", ""]) assert.ok(statusKnown(known), known);
  assert.equal(statusKnown("Some Brand New Status"), false);
});

test("every choice in the live sheet's Status dropdown is understood, numbered or not", () => {
  const live = { "1. Prospect": "New Request", "2. Not Started": "New Request", "3. NTQ - Need to Quote": "Scoping", "4. Quoted/ Pend Approval": "Awaiting Approval", "5. Approved": "Awaiting Deposit", "6. Active": null, "7. Invoiced / NP": "Awaiting Deposit", "8. Paid": "Awaiting Deposit", "9. Ord / Paid": "Procurement", RUSH: null, "8. On Hold": null, Paid: "Awaiting Deposit", Ordered: "Procurement", "Prep for Install": "Installation Planning", Completed: "Closed", Installed: "Installed", Cancelled: "Closed", "FFE Pres": "Presentation" };
  for (const [status, stage] of Object.entries(live)) {
    assert.equal(stageFromStatus(status), stage, status);
    assert.ok(statusKnown(status), status);
  }
});

test("the stage people read is the sheet's Status with its shorthand spelled out, and the stored text is untouched", () => {
  const { stageLabel, projectPhase: shownStage } = require("../lib/portal/requests.ts");
  for (const [status, words] of Object.entries({ "1. Prospect": "Prospect", "3. NTQ - Need to Quote": "Need to quote", "4. Quoted/ Pend Approval": "Quoted / Pending approval", "7. Invoiced / NP": "Invoiced / Not paid", "9. Ord / Paid": "Ordered / Paid", "13. Completed": "Completed", "Prep for Install": "Preparing for install", RUSH: "Rush", "8. On Hold": "On Hold", "FFE Pres": "FF&E presentation", "New/Other": "New / Other" })) {
    const { project } = reconcile({ project: ingested().project, snapshot: ingested().snapshot, row: sheetRow({ Status: status }), columns, ctx });
    assert.equal(project.request.sheetStatus, status);
    assert.equal(stageLabel(project), words);
    assert.equal(shownStage(project), words);
  }
  // A project that is not on the sheet still shows the stage set in the portal.
  assert.equal(stageLabel({ request: { stage: "Scoping" } }), "Scoping");
  assert.equal(shownStage({}), "Not recorded");
});

 test("new canonical Status choices sync without losing the raw sheet label", () => {
  const first = ingested();
  for (const status of ["Presentation", "Quote Sent", "Ordering", "Ordering items", "8. Paid"]) {
    const result = reconcile({project:first.project, snapshot:first.snapshot, row:sheetRow({...after(), Status:status}),columns,ctx});
    assert.equal(statusKnown(status),true);
    assert.equal(result.project.request.sheetStatus,status);
    assert.equal(result.project.request.stage, status === "Ordering items" ? "Ordering" : status === "8. Paid" ? "Awaiting Deposit" : status);
    assert.deepEqual(result.cells,[]);
  }
});


test("browser tooltips match the actual Smartsheet sync mapping", () => {
  const { FIELD_HINTS } = require("../lib/smartsheet/field-hints.ts");
  assert.deepEqual(FIELD_HINTS, Object.fromEntries(FIELD_MAP.map(field => [field.key, { columns: field.columns, pullOnly: !!field.pullOnly }])));
});

const { describeSource, smartsheetHint, columnHint } = require("../lib/smartsheet/field-hints.ts");
const { sheetSource } = require("../lib/smartsheet/sources.ts");
const URL_45 = "https://app.smartsheet.com/sheets/abc?rowId=500";
/** A project as staff receive it, linked to row 45. */
const staffView = (values = {}, edit = () => {}) => {
  const base = ingested().project;
  const source = { ...sheetRow({ City: "Longmont", State: "CO", "Quote No": 616, "Approved Budget": 30000, ...values }), rowNumber: 45, permaLink: URL_45 };
  const { project, snapshot } = reconcile({ project: { ...base, name: "", companyId: "", operatorId: "", location: "", summary: "", install: null, request: undefined }, row: source, columns, ctx, ingest: true });
  edit(project);
  project.smartsheet = { rowId: 500, ...require("../lib/smartsheet/mapping.ts").rowPlace(source), snapshot, details: rowDetails(source, columns), syncedAt: new Date() };
  return { ...project, sheetSource: sheetSource(project, ctx.orgName) };
};
const hint = (key, project, row) => describeSource(smartsheetHint(key), project, row);

test("tooltips name the exact cell and link to its row", () => {
  const project = staffView();
  for (const [key, title] of [["request.quoteReference", "Quote No, row 45"], ["request.quotedAmount", "Approved Budget, row 45"], ["name", "Community Name, row 45"], ["company", "Owner Group, row 45"], ["location", "City + State, row 45"], ["request.stage", "Status, row 45"], ["type", "Project Type, row 45"]]) {
    assert.equal(hint(key, project).title, title, key);
    assert.deepEqual(hint(key, project).links, [{ label: "Open row 45 in Smartsheet", url: URL_45 }], key);
  }
  assert.equal(describeSource(columnHint("Purchase Order"), project).title, "Purchase Order, row 45");
});
test("the request summary names the column it was copied from", () => {
  assert.equal(hint("request.summary", staffView()).title, "Community Name, row 45");
  assert.equal(hint("request.summary", staffView({ "Portal Summary": "Finish board" })).title, "Portal Summary, row 45");
  assert.equal(hint("request.summary", staffView({}, p => { p.request.summary = "Typed"; })).title, "Set in the portal");
});
test("tooltips don't credit a cell for a value it did not supply", () => {
  const changed = hint("request.quotedAmount", staffView({}, p => { p.request.quotedAmount = 5; }));
  assert.equal(changed.title, "Set in the portal");
  assert.match(changed.text, /different value in Approved Budget, row 45/);
  assert.match(hint("request.receivedAt", staffView()).text, /Date Requested, row 45 is blank.*day the project was linked/);
  assert.match(hint("payment", staffView()).text, /Status, row 45 in Smartsheet does not set this/);
  assert.match(hint("install", staffView()).text, /cell is blank/);
  assert.equal(hint("order", staffView()).title, "Set in the portal");
  assert.match(hint("name", { scopes: [] }).text, /no Smartsheet row/);
});
test("values from a quote's row name that row, not the project's", () => {
  const project = { scopes: [{ quote: "900" }, { quote: "901" }], install: null, sheetQuoteRows: [
    { rowId: 6, rowNumber: 51, rowUrl: "https://app.smartsheet.com/6", quote: "900", install: "2027-02-01" },
    { rowId: 7, rowNumber: 52, rowUrl: "https://app.smartsheet.com/7", quote: "901", install: "2027-01-15" }] };
  assert.equal(hint("install", project, 6).title, "SBD install week, row 51");
  assert.equal(hint("projectInstall", project).title, "SBD install week, row 52");
  assert.equal(hint("quotes", project).title, "Quote No, rows 51, 52");
  assert.equal(hint("quotes", project).links.length, 2);
});
test("clients never receive a row's number or link", () => {
  const { clientQuoteRow } = require("../lib/portal/requests.ts");
  assert.deepEqual(Object.keys(clientQuoteRow({ rowId: 1, rowNumber: 9, rowUrl: "https://x", quote: "1", name: "n", details: {} })).filter(key => /row|url/i.test(key)), []);
});

test("Ord / Paid moves a project to ordering and marks it paid, without a false conflict", () => {
  const first = ingested();
  // As the live row was: the status was already stored, before the portal knew what it meant.
  const snapshot = { ...first.snapshot, "request.sheetStatus": "9. Ord / Paid", "request.stage": null, payment: null };
  const result = reconcile({ project: first.project, snapshot, row: sheetRow({ ...after(), Status: "9. Ord / Paid" }), columns, ctx });
  assert.equal(result.project.request.stage, "Procurement");
  assert.equal(result.project.payment, "Paid");
  assert.deepEqual(result.issues, []);
});
test("fields the sync leaves alone are reported, so they do not look like a match", () => {
  const first = ingested();
  assert.deepEqual(reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow(after()), columns, ctx }).differences.filter((d) => d.kind === "changed-in-portal"), []);
  const edited = structuredClone(first.project);
  edited.location = "Denver, CO";
  edited.address = "1 Main Street";
  const result = reconcile({ project: edited, snapshot: first.snapshot, row: sheetRow(after()), columns, ctx });
  assert.deepEqual(result.changed, []);
  assert.deepEqual(result.cells, []);
  assert.ok(result.differences.some((d) => d.field === "Location" && d.kind === "changed-in-portal"));
  assert.ok(result.differences.some((d) => d.field === "Address" && d.kind === "blank-in-sheet"));
});
test("coverage counts projects clients can see, and says why the rest are not covered", () => {
  const { portalCoverage } = require("../lib/portal/coverage.ts");
  const now = new Date("2026-12-22T22:00:00Z"), at = "2026-12-22T21:45:00Z";
  const ok = { at, added: 0, more: false, error: "" };
  const base = { archived: false };
  const result = portalCoverage([
    { ...base, _id: "a", name: "A", smartsheet: { rowId: 1 }, filesFolder: "f", filesSync: ok, documents: [{ sourceItemId: "x" }] },
    { ...base, _id: "b", name: "B", sheetQuoteRows: [{ rowId: 2 }], filesFolder: "f", filesSync: ok, documents: [] },
    { ...base, _id: "c", name: "C", smartsheet: { rowId: 3 }, filesSync: { ...ok, error: "No folder" } },
    { ...base, _id: "d", name: "D" },
    { ...base, _id: "e", name: "E", smartsheet: { rowId: 5 }, filesFolder: "f", filesSync: { ...ok, at: "2026-12-19T00:00:00Z" } },
    { ...base, _id: "h", name: "Hidden", archived: true },
  ], now);
  assert.equal(result.total, 5);
  assert.equal(result.hidden, 1);
  assert.deepEqual([result.sheet.covered, result.sheet.quoteOnly], [4, 1]);
  assert.deepEqual(result.sheet.gaps.map((gap) => gap.name), ["D"]);
  assert.deepEqual([result.files.covered, result.files.empty], [2, 1]);
  assert.deepEqual(result.files.gaps.map((gap) => gap.name), ["C", "D", "E"]);
  assert.equal(result.files.gaps[0].reason, "No folder");
  const shared = (waiting) => portalCoverage([{ ...base, _id: "s", name: "S", smartsheet: { rowId: 6 }, filesFolder: "f", filesSync: { ...ok, shared: true, waiting }, documents: [] }], now).files;
  assert.match(shared(2).gaps[0].reason, /^2 files suggested/);
  assert.deepEqual([shared(0).covered, shared(0).gaps], [1, []], "covered once its suggestions are handled");
  assert.equal(result.both, 2);
});

test("a project whose row is not ticked is hidden from staff and clients, and cannot be brought back from the portal", () => {
  const { canRead } = require("../lib/portal/policy.ts");
  const staff = { id: "s", email: "s", role: "admin", memberships: [] };
  const client = { id: "c", email: "c", memberships: [{ organizationId: "company:a", role: "admin", active: true }] };
  const base = { _id: "p", companyId: "company:a", operatorId: "operator:a", archived: false };
  const ticked = { ...base, smartsheet: { rowId: 1, snapshot: { archived: false } } }, unticked = { ...base, smartsheet: { rowId: 1, snapshot: { archived: true } } };
  for (const actor of [staff, client]) assert.deepEqual([ticked, unticked, base].map((project) => canRead(actor, project)), [true, false, true]);
  process.env.SMARTSHEET_ACCESS_TOKEN = "fake-token-for-tests";
  try {
    const attached = { ...base, sheetQuoteRows: [{ rowId: 2 }] };
    for (const actor of [staff, client]) assert.deepEqual([ticked, unticked, base, attached].map((project) => canRead(actor, project)), [true, false, false, true]);
  } finally { delete process.env.SMARTSHEET_ACCESS_TOKEN; }
  assert.equal(canRead(staff, { ...ticked, archived: true }), true, "staff can still restore a ticked project they archived");

  const first = ingested();
  const off = reconcile({ project: first.project, snapshot: first.snapshot, row: sheetRow({ ...after(), "Portal Visible": false }), columns, ctx });
  assert.equal(off.project.archived, true);
  const restored = reconcile({ project: { ...off.project, archived: false }, snapshot: off.snapshot, row: sheetRow({ ...after(), "Portal Visible": false }), columns, ctx });
  assert.equal(restored.project.archived, true);
  const on = reconcile({ project: off.project, snapshot: off.snapshot, row: sheetRow(after()), columns, ctx });
  assert.equal(on.project.archived, false);
});
test("contract and bill of lading tooltips name their own cells", () => {
  const project = staffView({ "FFE Contract Executed": "2026-11-02", "BOL Complete Date": "2026-12-01" });
  assert.equal(hint("contractSigned", project).title, "FFE Contract Executed, row 45");
  assert.equal(hint("bolFinal", project).title, "BOL Complete Date, row 45");
  assert.match(hint("contractSigned", staffView()).text, /cell is blank/);
  assert.equal(hint("truckLoaded", project).title, "Set in the portal");
});
test("a cell the portal cannot use is quoted, not called blank or missing", () => {
  for (const [key, title, value] of [["contractSigned", "FFE Contract Executed", "N/A"], ["contractSigned", "FFE Contract Executed", "Week 40"], ["install", "SBD install week", "TBD"]]) {
    const { title: cell, text } = hint(key, staffView({ [title]: value }));
    assert.equal(cell, `${title}, row 45`);
    assert.ok(text.includes(`“${value}”`), text);
  }
});
test("place and state name the cell they are shown from", () => {
  const { projectState } = require("../lib/portal/names.ts");
  const shown = (values) => { const project = staffView(values); return { ...project, state: projectState(project) }; };
  assert.equal(hint("state", shown({})).title, "State, row 45");
  const named = shown({ "Community Name": "MI - Southland", City: "", State: "" });
  assert.equal(hint("state", named).title, "Community Name, row 45");
  assert.equal(hint("place", named).title, "Community Name, row 45");
  assert.equal(hint("place", shown({})).title, "City + State, row 45");
});
test("the request's tooltip matches what the page shows", () => {
  assert.equal(hint("requested", staffView()).title, "Nothing entered");
  assert.equal(hint("requested", staffView({ "Portal Summary": "Finish board" })).title, "Portal Summary, row 45");
  assert.equal(hint("requested", staffView({}, p => { p.request.summary = "Typed"; })).title, "Set in the portal");
});
