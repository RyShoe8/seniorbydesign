// End-to-end sync against a fake Smartsheet API and a real local database.
// Nothing here contacts Smartsheet. Run with: node --test tests/portal.smartsheet.local.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const { MongoMemoryReplSet } = require(path.join(os.tmpdir(), "sbd-portal-test-tools", "node_modules", "mongodb-memory-server"));
const root = path.resolve(__dirname, "..");
const Module = require("node:module");
for (const extension of [".ts"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};

const TITLES = ["Owner Group", "Project Type", "Quote No", "SBD install week", "Community Name", "Assigned to", "Portal Visible", "Status", "Notes", "Approved Budget", "Date Requested", "Client Contact", "Portal Summary", "Address", "City", "State", "Project Phase", "Purchase Order"];
const columns = TITLES.map((title, index) => ({ id: index + 1, title, type: title === "Assigned to" ? "CONTACT_LIST" : undefined }));
const cell = (title, value) => ({ columnId: columns.find((c) => c.title === title).id, value, displayValue: typeof value === "boolean" ? undefined : String(value) });
const makeRow = (id, values) => ({ id, cells: Object.entries(values).map(([title, value]) => cell(title, value)) });
const sheet = {
  id: 77, name: "Active Projects",
  columns,
  rows: [
    makeRow(1, { "Community Name": "1. On Order - Need to Install" }),
    makeRow(2, { "Owner Group": "002-Experience Senior Living", "Community Name": "ESL - Roland Park", "Portal Visible": false, Status: "Approved", Notes: "not for the portal yet" }),
    makeRow(3, { "Owner Group": "013-ReNew REIT", "Community Name": "GA - The Phoenix", "Portal Visible": true, Status: "Paid", "Project Phase": "8. Procurement", Notes: "client unhappy, internal", City: "Gainesville", State: "GA", "Approved Budget": 138317, "SBD install week": "2026-11-18", "Project Type": "Remodel", "Quote No": 664, "Purchase Order": "3106" }),
    makeRow(4, { "Community Name": "2026 Totals", "Portal Visible": true }),
  ],
};
const requests = [];
let confirmWrites = false;
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const target = String(url), method = init.method || "GET";
  requests.push({ target, method, body: init.body ? JSON.parse(init.body) : undefined });
  if (!target.startsWith("https://api.smartsheet.com/")) return realFetch(url, init);
  const respond = (data) => new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
  if (method === "GET" && target.includes("/sheets/77")) return respond(sheet);
  if (method === "PUT" && target.endsWith("/sheets/77/rows")) {
    for (const update of JSON.parse(init.body)) {
      const row = sheet.rows.find((r) => r.id === update.id);
      for (const change of update.cells) {
        row.cells = row.cells.filter((c) => c.columnId !== change.columnId);
        row.cells.push({ columnId: change.columnId, value: change.value, displayValue: String(change.value) });
      }
    }
    return respond(confirmWrites ? { resultCode: 0, result: JSON.parse(init.body).map(({ id }) => ({ id })) } : { result: [] });
  }
  return new Response(JSON.stringify({ message: `Unexpected ${method} ${target}` }), { status: 400 });
};
const writesTo = () => requests.filter((r) => r.target.startsWith("https://api.smartsheet.com/") && r.method !== "GET");

test("sync against the sheet's real shape", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGODB_URI = mongo.getUri();
  process.env.SMARTSHEET_ACCESS_TOKEN = "fake-token-for-tests";
  process.env.SMARTSHEET_SHEET_ID = "77";
  delete process.env.SMARTSHEET_WRITES_ENABLED;
  const { syncSheet, pushProjectSafely } = require("../lib/smartsheet/sync.ts");
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });
  const c = await collections();

  await t.test("preview stores nothing and writes nothing", async () => {
    const { plan, skipped } = await syncSheet({ dryRun: true });
    assert.deepEqual(plan.map((p) => [p.project, p.action]), [["GA - The Phoenix", "create"]]);
    assert.deepEqual(skipped.map((row) => [row.project, row.missing]), [["2026 Totals", ["Owner Group"]]], "a ticked row that cannot join is reported");
    assert.equal(await c.projects.countDocuments(), 0);
    assert.equal(await c.organizations.countDocuments(), 0);
    assert.deepEqual(writesTo(), []);
  });

  await t.test("only the ticked project row is ingested: no section headings, totals or unticked rows", async () => {
    await syncSheet();
    const all = await c.projects.find({}).toArray();
    assert.equal(all.length, 1);
    const p = all[0];
    assert.equal(p.name, "GA - The Phoenix");
    assert.equal(p.companyId, "company:renew-reit");
    assert.equal(p.location, "Gainesville, GA");
    assert.equal(p.install, "2026-11-18");
    assert.equal(p.payment, "Paid");
    assert.equal(p.request.projectPhase, "8. Procurement");
    assert.equal(p.request.stage, "Awaiting Deposit");
    assert.equal(p.request.internalNotes, "client unhappy, internal");
    assert.equal(p.smartsheet.details["Purchase Order"], "3106");
    assert.equal((await c.organizations.findOne({ _id: "company:renew-reit" })).name, "ReNew REIT");
    assert.ok(await c.organizations.findOne({ _id: "operator:renew-reit" }));
  });

  await t.test("with writes off, a sync sends nothing to the sheet", async () => {
    assert.deepEqual(writesTo(), []);
    const before = (await c.projects.findOne({})).version;
    const { plan, applied } = await syncSheet();
    assert.equal((await c.projects.findOne({})).version, before, "an unchanged re-run must not bump the project");
    assert.deepEqual([applied, plan[0].current, plan[0].hidden], [true, true, false]);
  });

  await t.test("with writes off, a portal edit stays in the portal", async () => {
    const p = await c.projects.findOne({});
    await c.projects.updateOne({ _id: p._id }, { $set: { "request.projectPhase": "9. Project Closeout" } });
    await pushProjectSafely(p._id);
    assert.deepEqual(writesTo(), []);
  });

  await t.test("with writes on, only the changed cell is sent, by update, and nothing is blanked", async () => {
    process.env.SMARTSHEET_WRITES_ENABLED = "true";
    const p = await c.projects.findOne({});
    await c.projects.updateOne({ _id: p._id }, { $set: { summary: "", "request.contactName": "" } });
    await pushProjectSafely(p._id);
    const writes = writesTo();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].method, "PUT");
    assert.deepEqual(writes[0].body, [{ id: 3, cells: [{ columnId: columns.find((col) => col.title === "Project Phase").id, value: "9. Project Closeout", strict: false }] }]);
  });

  await t.test("a phase changed on the sheet reaches the portal, and the echo does not write back", async () => {
    const row = sheet.rows[2];
    const phase = columns.find((col) => col.title === "Project Phase").id;
    row.cells.find((x) => x.columnId === phase).value = "10. Completed";
    row.cells.find((x) => x.columnId === phase).displayValue = "10. Completed";
    const count = writesTo().length;
    await syncSheet();
    assert.equal((await c.projects.findOne({})).request.projectPhase, "10. Completed");
    await syncSheet();
    assert.equal(writesTo().length, count);
  });

  await t.test("the switch overrides the site setting, and edits made while off are sent once it is back on", async () => {
    const { setSheetWrites, sheetWritesEnabled } = require("../lib/smartsheet/writes.ts");
    const { updateRowCells } = require("../lib/smartsheet/client.ts");
    const phase = columns.find((col) => col.title === "Project Phase").id;
    const budget = columns.find((col) => col.title === "Approved Budget").id;
    const at = (id) => sheet.rows[2].cells.find((x) => x.columnId === id);
    assert.equal(await sheetWritesEnabled(), true, "the site setting applies until the switch is used");
    await setSheetWrites(false);
    assert.equal(await sheetWritesEnabled(), false);
    const count = writesTo().length;
    const p = await c.projects.findOne({});
    await c.projects.updateOne({ _id: p._id }, { $set: { "request.projectPhase": "9. Project Closeout", "request.quotedAmount": 100 } });
    await pushProjectSafely(p._id);
    await syncSheet();
    await assert.rejects(updateRowCells(77, [{ id: 3, cells: [{ columnId: phase, value: "x", strict: false }] }]), /turned off/);
    Object.assign(at(budget), { value: 200000, displayValue: "200000" });
    await syncSheet();
    assert.equal(writesTo().length, count, "nothing reaches the sheet while off");
    let now = await c.projects.findOne({});
    assert.equal(now.request.projectPhase, "9. Project Closeout", "the portal keeps its edit");
    assert.equal(now.request.quotedAmount, 200000, "a cell changed on the sheet wins");

    delete process.env.SMARTSHEET_WRITES_ENABLED;
    await setSheetWrites(true);
    await syncSheet().catch(() => undefined);
    assert.equal(writesTo().length, count + 1);
    assert.deepEqual(writesTo().at(-1).body, [{ id: 3, cells: [{ columnId: phase, value: "9. Project Closeout", strict: false }] }]);
    await syncSheet();
    assert.equal(writesTo().length, count + 1, "sent once");
  });

  await t.test("moving a project changes its row's Owner Group, using only names the sheet has", async () => {
    const { setSheetWrites } = require("../lib/smartsheet/writes.ts");
    confirmWrites = true;
    const owner = columns.find((col) => col.title === "Owner Group");
    const cellNow = () => sheet.rows[2].cells.find((x) => x.columnId === owner.id).value;
    const original = await c.projects.findOne({ "smartsheet.rowId": 3 });
    const move = (id) => c.projects.updateOne({ _id: original._id }, { $set: { companyId: id }, $inc: { version: 1 } });
    await c.organizations.insertMany([["company:esl", "Experience Senior Living"], ["company:nowhere", "Nowhere Living"]].map(([_id, name]) => ({ _id, type: "company", slug: _id.split(":")[1], name, active: true, version: 1, createdAt: new Date() })));

    await move("company:esl");
    let count = writesTo().length;
    assert.equal(await pushProjectSafely(original._id), "same");
    assert.deepEqual(writesTo().at(-1).body, [{ id: 3, cells: [{ columnId: owner.id, value: "002-Experience Senior Living", strict: false }] }], "the number is kept, and no other cell is sent");
    await syncSheet();
    assert.equal(writesTo().length, count + 1, "sent once");
    assert.equal((await c.projects.findOne({ _id: original._id })).companyId, "company:esl", "the next update keeps the move");

    count = writesTo().length;
    await move("company:nowhere");
    assert.equal(await pushProjectSafely(original._id), "no-choice");
    await syncSheet();
    assert.equal(writesTo().length, count, "a name the sheet does not have is never written");
    owner.options = ["002-Experience Senior Living", "013-ReNew REIT", "044-Nowhere Living"];
    assert.equal(await pushProjectSafely(original._id), "same");
    assert.equal(cellNow(), "044-Nowhere Living", "a choice no row uses yet can be picked");

    await setSheetWrites(false);
    await move(original.companyId);
    assert.equal(await pushProjectSafely(original._id), "off");
    await syncSheet();
    assert.equal(cellNow(), "044-Nowhere Living");
    await setSheetWrites(true);
    await syncSheet();
    assert.equal(cellNow(), "013-ReNew REIT", "a move made while off is sent once it is back on");

    count = writesTo().length;
    await c.organizations.updateOne({ _id: original.companyId }, { $set: { name: "RenewREIT" } });
    assert.equal(await pushProjectSafely(original._id), "same");
    await c.organizations.updateOne({ _id: original.companyId }, { $set: { name: "Something Else" } });
    await pushProjectSafely(original._id);
    assert.equal(writesTo().length, count, "renaming an organization in the portal does not touch the sheet");
    await c.organizations.updateOne({ _id: original.companyId }, { $set: { name: "ReNew REIT" } });
    await c.organizations.deleteMany({ _id: { $in: ["company:esl", "company:nowhere"] } });
    delete owner.options;
    confirmWrites = false;
  });

  await t.test("every request made was a read or a cell update", () => {
    const methods = new Set(requests.filter((r) => r.target.startsWith("https://api.smartsheet.com/")).map((r) => r.method));
    assert.deepEqual([...methods].sort(), ["GET", "PUT"]);
  });

  await t.test("an owner spelled differently uses the existing company instead of creating another", async () => {
    await c.organizations.insertOne({ _id: "company:legendliving", type: "company", slug: "legendliving", name: "LegendLiving", active: true, version: 1, createdAt: new Date() });
    sheet.rows.push(makeRow(5, { "Owner Group": "099-Legend Living", "Community Name": "TX - Legend", "Portal Visible": true, Status: "Quoting" }));
    await syncSheet();
    assert.equal((await c.projects.findOne({ name: "TX - Legend" })).companyId, "company:legendliving");
    assert.equal(await c.organizations.findOne({ _id: "company:legend-living" }), null);
    sheet.rows.pop();
  });

  await t.test("a row whose quote is on a portal project attaches to it, read-only, leaving the project alone", async () => {
    await c.projects.insertOne({ _id: "existing", sourceId: "existing", name: "The Community", companyId: "company:legendliving", operatorId: "company:legendliving", location: "", address: "", summary: "", scopes: [{ code: "MC", label: "Memory Care", quote: "900", approval: "Approved", revision: 1 }, { code: "AL", label: "Assisted Living", quote: "901", approval: "Approved", revision: 1 }], documents: [{ id: "d", name: "Quote", url: "u", category: "Quotes", historical: false }], payment: "Paid", order: "Ordered", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date() });
    const before = await c.projects.findOne({ _id: "existing" });
    const count = await c.projects.countDocuments();
    sheet.rows.push(makeRow(6, { "Owner Group": "099-Legend Living", "Community Name": "TX - The Community - MC", "Portal Visible": true, "Quote No": 900, "SBD install week": "2027-02-01", "Project Phase": "8. Procurement", Notes: "internal only" }));
    sheet.rows.push(makeRow(7, { "Owner Group": "099-Legend Living", "Community Name": "TX - The Community - AL", "Portal Visible": true, "Quote No": 901, "SBD install week": "2027-01-15" }));
    const writes = writesTo().length;

    const preview = await syncSheet({ dryRun: true });
    assert.equal(preview.plan.find((p) => p.rowId === 6).action, "quote");
    assert.deepEqual(preview.plan.find((p) => p.rowId === 6).issues, []);
    assert.equal((await c.projects.findOne({ _id: "existing" })).sheetQuoteRows, undefined, "preview stores nothing");

    await syncSheet();
    assert.equal(await c.projects.countDocuments(), count, "no new project");
    const after = await c.projects.findOne({ _id: "existing" });
    assert.deepEqual(after.sheetQuoteRows.map((r) => [r.quote, r.install, r.projectPhase]), [["900", "2027-02-01", "8. Procurement"], ["901", "2027-01-15", undefined]]);
    assert.equal(after.sheetQuoteRows[0].details.Notes, "internal only");
    for (const field of ["version", "scopes", "documents", "payment", "order", "install", "name", "archived", "updatedAt"]) assert.deepEqual(after[field], before[field], field);
    assert.equal(after.smartsheet, undefined);
    assert.equal(writesTo().length, writes, "nothing is written to the sheet");

    const { projectInstall, clientQuoteRow } = require("../lib/portal/requests.ts");
    assert.equal(projectInstall(after), "2027-01-15");
    assert.equal(projectInstall({ ...after, install: "2027-03-01" }), "2027-03-01");
    const client = clientQuoteRow(after.sheetQuoteRows[0]);
    assert.deepEqual(Object.keys(client).sort(), ["install", "name", "projectPhase", "quote"]);
    assert.doesNotMatch(JSON.stringify(client), /internal only/);

    const repeat = JSON.stringify(after.sheetQuoteRows);
    assert.equal(preview.plan.find((p) => p.rowId === 6).current, false);
    assert.equal((await syncSheet()).plan.find((p) => p.rowId === 6).current, true, "an attached row reads as up to date");
    assert.equal(JSON.stringify((await c.projects.findOne({ _id: "existing" })).sheetQuoteRows), repeat);

    sheet.rows.find((r) => r.id === 6).cells.find((x) => x.columnId === columns.find((col) => col.title === "Portal Visible").id).value = false;
    await syncSheet();
    assert.deepEqual((await c.projects.findOne({ _id: "existing" })).sheetQuoteRows.map((r) => r.quote), ["901"], "unticking drops the row");

    sheet.rows.splice(-2, 2);
    await syncSheet();
    const cleared = await c.projects.findOne({ _id: "existing" });
    assert.equal(cleared.sheetQuoteRows, undefined, "removing the rows clears them");
    assert.equal(cleared.scopes.length, 2, "quotes stay");
  });

  await t.test("an unticked row stays linked, is counted apart from ticked rows, and is flagged as hidden", async () => {
    const { sheetStatus } = require("../lib/smartsheet/sync.ts");
    const tick = sheet.rows[2].cells.find((x) => x.columnId === columns.find((col) => col.title === "Portal Visible").id);
    let status = await sheetStatus();
    assert.deepEqual([status.linked, status.sheet.rows, status.unticked], [1, 2, 0], "the ticked totals row is not in the portal");
    tick.value = false;
    await syncSheet();
    const entry = (await syncSheet({ dryRun: true })).plan.find((p) => p.rowId === 3);
    assert.deepEqual([entry.current, entry.hidden], [true, true]);
    status = await sheetStatus();
    assert.deepEqual([status.linked, status.sheet.rows, status.unticked], [0, 1, 1]);
    assert.ok(status.coverage.hidden >= 1);
    tick.value = true;
    await syncSheet();
  });

  await t.test("projects not on the sheet are listed with what is attached, and removed only when chosen", async () => {
    const { leftoverProjects, removeLeftovers } = require("../lib/portal/leftovers.ts");
    const admin = { id: "a", email: "admin@example.test", role: "admin", memberships: [] };
    const seed = await c.projects.findOne({ _id: "existing" });
    await c.events.insertOne({ _id: "seed-import", projectId: "existing", action: "import", actorId: "a", email: "admin@example.test", at: new Date(), note: "", before: null, after: null });
    const [item, ...rest] = (await leftoverProjects()).filter((entry) => entry.id === "existing");
    assert.equal(rest.length, 0);
    assert.deepEqual([item.origin, item.quotes, item.approved, item.files, item.changes], ["import", 2, 2, 1, 0]);
    const linked = await c.projects.findOne({ name: "GA - The Phoenix" });
    assert.ok(!(await leftoverProjects()).some((entry) => entry.id === linked._id), "a linked project is never listed");
    await assert.rejects(removeLeftovers([{ id: "existing", version: seed.version }, { id: linked._id, version: linked.version }], admin), /Nothing was removed/);
    await assert.rejects(removeLeftovers([{ id: "existing", version: seed.version + 1 }], admin), /has changed/);
    assert.ok(await c.projects.findOne({ _id: "existing" }), "a refused request removes nothing");
    await removeLeftovers([{ id: "existing", version: seed.version }], admin);
    assert.equal(await c.projects.findOne({ _id: "existing" }), null);
    const { removedAt, removedBy, ...kept } = await c.db.collection("portalRemovedProjects").findOne({ _id: "existing" });
    assert.deepEqual(kept, seed, "the whole project is kept");
    assert.equal(removedBy, "admin@example.test");
    const { sheetStatus } = require("../lib/smartsheet/sync.ts");
    const before = await c.projects.findOne({ _id: linked._id });
    await c.projects.updateOne({ _id: linked._id }, { $set: { "smartsheet.snapshot.archived": true }, $unset: { sheetQuoteRows: "" } });
    assert.ok((await sheetStatus()).untickedNames.includes("GA - The Phoenix"), "a project hidden by its tick is named");
    await c.projects.replaceOne({ _id: linked._id }, before);
    assert.ok(!(await sheetStatus()).untickedNames.includes("GA - The Phoenix"));
  });

  await t.test("removing an imported project turns each of its quote rows into its own project", async () => {
    const { leftoverProjects, removeLeftovers } = require("../lib/portal/leftovers.ts");
    const admin = { id: "a", email: "admin@example.test", role: "admin", memberships: [] };
    const { removedAt, removedBy, ...imported } = await c.db.collection("portalRemovedProjects").findOne({ _id: "existing" });
    await c.projects.insertOne(imported);
    sheet.rows.push(makeRow(8, { "Owner Group": "099-Legend Living", "Community Name": "TX - The Community - MC", "Portal Visible": true, "Quote No": 900, "Project Phase": "8. Procurement" }));
    sheet.rows.push(makeRow(9, { "Owner Group": "099-Legend Living", "Community Name": "TX - The Community - AL", "Portal Visible": true, "Quote No": 901 }));
    await syncSheet();
    const [item] = (await leftoverProjects()).filter((entry) => entry.id === "existing");
    assert.deepEqual(item.rows, [{ name: "TX - The Community - MC", quote: "900" }, { name: "TX - The Community - AL", quote: "901" }]);
    const held = await c.projects.findOne({ _id: "existing" }), writes = writesTo().length, mail = await c.db.collection("portalNotifications").countDocuments();
    assert.deepEqual(await removeLeftovers([{ id: "existing", version: item.version }], admin), { attached: true });
    await syncSheet();
    const made = await c.projects.find({ name: /^TX - The Community/ }).sort({ name: 1 }).toArray();
    assert.deepEqual(made.map((p) => [p.name, p.smartsheet.rowId, p.request.quoteReference, p.companyId, p.archived]), [
      ["TX - The Community - AL", 9, "901", "company:legendliving", false], ["TX - The Community - MC", 8, "900", "company:legendliving", false],
    ]);
    const copy = await c.db.collection("portalRemovedProjects").findOne({ _id: "existing" });
    assert.deepEqual([copy.scopes, copy.documents, copy.sheetQuoteRows], [held.scopes, held.documents, held.sheetQuoteRows], "quotes, approvals and files are in the kept copy");
    assert.equal(writesTo().length, writes, "nothing is written to the sheet");
    assert.equal(await c.db.collection("portalNotifications").countDocuments(), mail, "nobody is emailed");
    await syncSheet();
    assert.equal(await c.projects.countDocuments({ name: /^TX - The Community/ }), 2, "a later update adds nothing");
    sheet.rows.splice(-2, 2);
    await c.projects.deleteMany({ name: /^TX - The Community/ });
  });

  await t.test("an archived project attached by quote is listed as archived, and links once renamed to match its row", async () => {
    const { leftoverProjects } = require("../lib/portal/leftovers.ts");
    const { removedAt, removedBy, ...imported } = await c.db.collection("portalRemovedProjects").findOne({ _id: "existing" });
    await c.projects.insertOne({ ...imported, archived: true });
    sheet.rows.push(makeRow(10, { "Owner Group": "099-Legend Living", "Community Name": "TX - The Community - MC", "Portal Visible": true, "Quote No": 900 }));
    await syncSheet();
    const [item] = (await leftoverProjects()).filter((entry) => entry.id === "existing");
    assert.deepEqual([item.archived, item.rows.length], [true, 1]);
    await c.projects.updateOne({ _id: "existing" }, { $set: { name: "TX - The Community - MC" } });
    await syncSheet();
    const linked = await c.projects.findOne({ _id: "existing" });
    assert.deepEqual([linked.smartsheet.rowId, linked.archived, linked.sheetQuoteRows], [10, false, undefined]);
    assert.deepEqual([linked.scopes, linked.documents], [imported.scopes, imported.documents], "quotes, approvals and files stay");
    assert.equal(await c.projects.countDocuments({ name: "TX - The Community - MC" }), 1);
    sheet.rows.pop();
    await c.projects.deleteOne({ _id: "existing" });
  });

  await t.test("a row removed from the sheet unlinks the project and keeps it", async () => {
    const [removed] = sheet.rows.splice(2, 1);
    await syncSheet();
    const p = await c.projects.findOne({ name: "GA - The Phoenix" });
    assert.ok(p, "project still exists");
    assert.equal(p.smartsheet, undefined);
    sheet.rows.push(removed);
  });
});
