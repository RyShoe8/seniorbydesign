// Hidden documents and staff-only notes, checked through the real routes against an in-memory database.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const { MongoMemoryReplSet } = require(path.join(process.env.SBD_TEST_MODULES || path.join(os.tmpdir(), "sbd-portal-test-tools", "node_modules"), "mongodb-memory-server"));

const root = path.resolve(__dirname, "..");
const Module = require("node:module");
let session = null;
const realLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === "next-auth") return { getServerSession: async () => session };
  return realLoad.call(this, request, parent, isMain);
};
require.extensions[".ts"] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};

const ORIGIN = "https://seniorbydesign.com";
const SP = "https://seniorbydesign.sharepoint.com/sites/x/Shared%20Documents/";
const get = (handler, url) => handler(new Request(`${ORIGIN}${url}`, { headers: { origin: ORIGIN } }));
const post = (handler, body) => handler(new Request(`${ORIGIN}/api/portal/manage-project`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body) }));

test("hidden documents and staff notes", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGODB_URI = mongo.getUri();
  const { getUsersCollection } = require("../lib/db.ts");
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const projectsRoute = require("../app/api/portal/projects/route.ts");
  const documentsRoute = require("../app/api/portal/documents/route.ts");
  const workflowRoute = require("../app/api/portal/workflow/route.ts");
  const manageRoute = require("../app/api/portal/manage-project/route.ts");
  const { mergeFiles } = require("../lib/sharepoint/files.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });

  const users = await getUsersCollection();
  const c = await collections();
  const staff = (await users.insertOne({ email: "team@example.test", role: "team", portalAccess: true, sessionVersion: 0 })).insertedId;
  const client = (await users.insertOne({ email: "client@example.test", role: "external", sessionVersion: 0 })).insertedId;
  await c.organizations.insertMany([{ _id: "org1", name: "Owner Co", type: "company", active: true }, { _id: "org2", name: "Operator Co", type: "operator", active: true }]);
  await c.memberships.insertOne({ _id: `${client}:org1`, userId: client.toString(), organizationId: "org1", role: "member", active: true, email: "client@example.test" });
  const doc = (id, name, category, extra = {}) => ({ id, name, url: `${SP}${encodeURIComponent(name)}`, category, historical: false, ...extra });
  await c.projects.insertOne({
    _id: "p1", sourceId: "p1", companyId: "org1", operatorId: "org2", name: "The Phoenix", location: "", address: "", summary: "",
    scopes: [{ code: "AL", label: "Assisted living", quote: "747", approval: "Needs Approval", revision: 1, documentId: "q1", revisionConfirmed: true }],
    documents: [
      doc("q1", "Quote 747.pdf", "Quotes"),
      doc("b1", "Budget.pdf", "Documents", { sourceKey: "budget", historical: true, revision: 1 }),
      doc("b2", "Budget.pdf", "Documents", { sourceKey: "budget", revision: 2 }),
      doc("p1doc", "Presentation.pdf", "Presentations"),
    ],
    smartsheet: { details: { Notes: "private" } }, sheetQuoteRows: [{ quote: "747", name: "Lounge", rowId: 42, details: { Notes: "private" } }],
    request: { summary: "Remodel", stage: "Ordering", notes: "staff typed note", internalNotes: "sheet Notes column", clientNotes: "for the client", quotedAmount: 138317 },
    payment: "Paid", order: "Ordered", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date(),
  });
  await c.events.insertMany([
    { _id: "e1", projectId: "p1", action: "files-imported", actorId: "x", email: "team@example.test", at: new Date(1), note: "Saved Budget.pdf as version 2", before: null, after: null },
    { _id: "e2", projectId: "p1", action: "files-imported", actorId: "x", email: "team@example.test", at: new Date(2), note: "Saved Presentation.pdf as version 1", before: null, after: null },
  ]);
  const as = (id) => { session = { user: { id: id.toString(), sessionVersion: 0 } }; };
  const project = async () => c.projects.findOne({ _id: "p1" });
  const clientView = async () => { as(client); return (await (await get(projectsRoute.GET, "/api/portal/projects")).json()).projects[0]; };

  await t.test("clients never receive staff notes or the quoted amount", async () => {
    const p = await clientView();
    assert.equal(p.request.notes, undefined);
    assert.equal(p.canApprove, false);
    assert.equal(p.smartsheetDetails, undefined);
    assert.equal(p.sheetQuoteRows[0].details, undefined);
    assert.equal(p.sheetQuoteRows[0].rowId, undefined);
    assert.equal(p.request.internalNotes, undefined);
    assert.equal(p.request.quotedAmount, undefined);
    assert.equal(p.request.clientNotes, "for the client");
    as(staff);
    const s = (await (await get(projectsRoute.GET, "/api/portal/projects")).json()).projects[0];
    assert.equal(s.request.notes, "staff typed note");
    assert.equal(s.request.internalNotes, "sheet Notes column");
  });

  await t.test("a client can't hide documents", async () => {
    as(client);
    const r = await post(manageRoute.POST, { action: "document-visibility", id: "p1", version: 1, documentId: "b2", hidden: true });
    assert.equal(r.status, 403);
  });

  await t.test("staff hide a document and every version of it", async () => {
    as(staff);
    const r = await post(manageRoute.POST, { action: "document-visibility", id: "p1", version: 1, documentId: "b2", hidden: true });
    assert.equal(r.status, 200, JSON.stringify(await r.clone().json()));
    const docs = (await project()).documents;
    assert.deepEqual(docs.filter((d) => d.hidden).map((d) => d.id).sort(), ["b1", "b2"]);
    assert.ok(await c.events.findOne({ projectId: "p1", action: "document-hidden" }));
  });

  await t.test("clients don't receive hidden documents, can't open them, and don't see them in history", async () => {
    const p = await clientView();
    assert.deepEqual(p.documents.map((d) => d.id).sort(), ["p1doc", "q1"]);
    assert.equal((await get(documentsRoute.GET, "/api/portal/documents?project=p1&document=b2")).status, 404);
    assert.equal((await get(documentsRoute.GET, "/api/portal/documents?project=p1&document=b1")).status, 404, "earlier versions too");
    assert.equal((await get(documentsRoute.GET, "/api/portal/documents?project=p1&document=q1")).status, 302, "visible documents still open");
    const history = await (await get(workflowRoute.GET, "/api/portal/workflow?project=p1")).json();
    assert.deepEqual(history.map((e) => e.note), ["Saved Presentation.pdf as version 1"]);
  });

  await t.test("staff still see and open hidden documents, and see the history", async () => {
    as(staff);
    const p = (await (await get(projectsRoute.GET, "/api/portal/projects")).json()).projects[0];
    assert.equal(p.documents.find((d) => d.id === "b2").hidden, true);
    assert.equal((await get(documentsRoute.GET, "/api/portal/documents?project=p1&document=b2")).status, 302);
    const history = await (await get(workflowRoute.GET, "/api/portal/workflow?project=p1")).json();
    assert.equal(history.length, 3);
  });

  await t.test("a quote waiting for client approval keeps its document visible", async () => {
    as(staff);
    const r = await post(manageRoute.POST, { action: "document-visibility", id: "p1", version: 2, documentId: "q1", hidden: true });
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, /Quote 747 is waiting for client approval/);
    assert.equal((await project()).documents.find((d) => d.id === "q1").hidden, undefined);
  });

  await t.test("a newer version of a hidden document arrives hidden", () => {
    const docs = [doc("b2", "Budget.pdf", "Documents", { sourceKey: "budget", revision: 2, hidden: true, storageId: "s2", contentHash: "h2" })];
    const merged = mergeFiles(docs, [doc("b3", "Budget.pdf", "Documents", { sourceKey: "budget", storageId: "s3", contentHash: "h3" })]);
    assert.equal(merged.documents.at(-1).hidden, true);
    assert.equal(merged.documents.at(-1).revision, 3);
    const fresh = mergeFiles([], [doc("n1", "New.pdf", "Documents", { sourceKey: "new", storageId: "s", contentHash: "h" })]);
    assert.equal(fresh.documents[0].hidden, undefined, "new documents are visible by default");
  });

  await t.test("showing it again gives clients the document back", async () => {
    as(staff);
    const r = await post(manageRoute.POST, { action: "document-visibility", id: "p1", version: 2, documentId: "b2", hidden: false });
    assert.equal(r.status, 200);
    const p = await clientView();
    assert.deepEqual(p.documents.map((d) => d.id).sort(), ["b1", "b2", "p1doc", "q1"]);
  });

  await t.test("staff save before and after photos; clients get a space only when both are there", async () => {
    const photosRoute = require("../app/api/portal/photos/route.ts");
    const draft = (id, projectId = "p1") => ({ _id: id, id, projectId, storageId: `blob:${id}`, thumbId: `blob:${id}-s`, width: 4, height: 3, name: "IMG.heic", source: "upload", addedAt: "" });
    await c.db.collection("portalPhotoDrafts").insertMany([draft("a"), draft("b"), draft("elsewhere", "p2")]);
    const save = (body) => post(photosRoute.POST, { projectId: "p1", action: "save", ...body });
    as(client);
    assert.equal((await save({ name: "Lobby", before: "a" })).status, 403);
    as(staff);
    assert.equal((await save({ name: "Lobby", before: "elsewhere" })).status, 409, "another project's photo is refused");
    const first = await (await save({ name: "Lobby", before: "a" })).json();
    assert.equal(first.visible, false);
    assert.deepEqual((await clientView()).spaces, []);
    assert.equal((await get(photosRoute.GET, "/api/portal/photos?project=p1&photo=a")).status, 404);
    // The file sync changing the project meanwhile doesn't block a save.
    await c.projects.updateOne({ _id: "p1" }, { $inc: { version: 1 } });
    as(staff);
    const second = await save({ name: "Lobby", spaceId: first.id, version: 1, before: "a", after: "b" });
    assert.equal((await second.json()).visible, true);
    assert.equal((await save({ name: "Lounge", spaceId: first.id, version: 1 })).status, 409, "an out-of-date edit is refused");
    const seen = await clientView();
    assert.deepEqual(seen.spaces.map((space) => [space.name, space.before.id, space.after.id]), [["Lobby", "a", "b"]]);
    assert.doesNotMatch(JSON.stringify(seen.spaces), /blob:|IMG/);
    assert.equal((await post(photosRoute.POST, { projectId: "p1", action: "remove", spaceId: first.id, version: 2 })).status, 403);
  });
});
