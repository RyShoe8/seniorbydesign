// Several projects of one client sharing a SharePoint folder: files are suggested, and arrive only once approved.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
let MongoMemoryReplSet;
try { ({ MongoMemoryReplSet } = require("mongodb-memory-server")); }
catch { ({ MongoMemoryReplSet } = require(path.join(process.env.SBD_TEST_MODULES || path.join(require("node:os").tmpdir(), "sbd-portal-test-tools", "node_modules"), "mongodb-memory-server"))); }
const root = path.resolve(__dirname, "..");
const load = Module._load;
Module._load = function (id, parent, main) {
  if (/portal\/file-store$|^\.\/file-store$/.test(id)) return { storeFile: async (_, hash) => `blob:${hash}` };
  return load.call(this, id, parent, main);
};
for (const extension of [".ts", ".tsx"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};

// A small stand-in for the library: folders and files by id, and the list of changes Microsoft would report.
const items = {}, LIBRARY = "Comm - Remodels";
const put = (id, parent, name, bytes) => { items[id] = { id, parent, name, bytes, eTag: `${id}-${(items[id]?.n || 0) + 1}`, n: (items[id]?.n || 0) + 1 }; return id; };
const pathOf = (id) => (items[id].parent ? `${pathOf(items[id].parent)}/` : "") + items[id].name;
const byPath = (wanted) => Object.keys(items).find((id) => pathOf(id) === wanted);
const view = (id) => {
  const { name, bytes, eTag, parent } = items[id];
  return { id, name, eTag, size: bytes?.length, webUrl: "x", lastModifiedDateTime: "2026-12-22T00:00:00Z", ...(bytes ? { file: { mimeType: "application/pdf" } } : { folder: {} }),
    parentReference: { id: parent, path: `/drives/drive/root:${parent ? `/${pathOf(parent).split("/").map(encodeURIComponent).join("/")}` : ""}` } };
};
let changes = [], calls = [], failure = null, hold = null;
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes("login.microsoftonline.com")) return Response.json({ access_token: "token" });
  if (url.startsWith("https://download.test/")) return new Response(items[url.split("/").pop()].bytes);
  if (!url.startsWith("https://graph.microsoft.com/v1.0/")) return realFetch(url, init);
  const route = decodeURIComponent(url.slice("https://graph.microsoft.com/v1.0/".length));
  calls.push(route);
  if (hold) await hold;
  if (route.startsWith("sites/")) return Response.json({ id: route.endsWith("/drive") ? "drive" : "site" });
  if (failure?.when.test(route)) return Response.json({ error: { code: "x" } }, { status: failure.status, headers: failure.headers });
  if (route.includes("/root/delta")) {
    const value = route.includes("token=latest") ? [] : changes.map((id) => { const { parentReference, ...item } = view(id); return { ...item, parentReference: { id: parentReference.id } }; });
    changes = [];
    return Response.json({ value, "@odata.deltaLink": "https://graph.microsoft.com/v1.0/drives/drive/root/delta?token=next" });
  }
  const [target, query = ""] = route.split("?");
  const kids = target.endsWith("/children"), content = target.endsWith("/content");
  const body = target.replace(/:?\/(children|content)$/, "");
  const id = body.includes("root:/") ? byPath(body.split("root:/")[1]) : body.split("/items/")[1];
  if (!items[id]) return Response.json({ error: { code: "itemNotFound" } }, { status: 404 });
  if (content) return new Response(null, { status: 302, headers: { location: `https://download.test/${id}` } });
  if (kids) return Response.json({ value: Object.keys(items).filter((key) => items[key].parent === id).map(view) });
  return Response.json(view(id));
};
const pdf = (text) => Buffer.from(`%PDF-1.7 ${text}`);

test("suggestions come from quote numbers first, then the words that set a project apart", () => {
  const { suggestProject } = require("../lib/sharepoint/sort.ts");
  const three = [
    { id: "cab", name: "GA - The Phoenix at Lake Lanier - MC BuiltIn Cabinet", quotes: ["816"] },
    { id: "fee", name: "GA - The Phoenix at Lake Lanier -AL - (Design Fee - Carpet, Paint)", quotes: [] },
    { id: "main", name: "The Phoenix at Lake Lanier", quotes: ["689", "664"] },
  ];
  const pick = (path, projects = three) => suggestProject(path, projects).projectId;
  assert.equal(pick("Quotes/Phoenix Quote 816 REV 2 10.20.26.pdf"), "cab");
  assert.equal(pick("Quotes/Renew Reit_Quote_664.pdf"), "main");
  assert.equal(pick("Quote 689/Scope.pdf"), "main", "the folder's number counts");
  assert.equal(pick("Quotes/MC Cabinet Quote 689.pdf"), "main", "a number beats words");
  assert.equal(pick("Quotes/Quote 900.pdf"), null, "an unknown quote number is left to staff");
  assert.equal(pick("Quotes/Quote 689 and 816.pdf"), null);
  assert.equal(pick("Built-In Drawings.pdf"), "cab");
  assert.equal(pick("Carpet & Paint/Schedule.pdf"), "fee");
  assert.equal(pick("Lanier AL & MC FFE Presentation.pdf"), null, "fits two projects equally");
  assert.equal(pick("Memory Care Floor Plan.pdf"), "cab");
  assert.equal(pick("SBD Agreement 6-8-2016.pdf"), "main", "dates are not quote numbers");
  // Once the imported project is gone, its rows are projects of their own and there is no main one.
  const four = [three[0], three[1], { id: "alffe", name: "GA - The Phoenix at Lake Lanier - AL - FF&E", quotes: ["689"] }, { id: "mcffe", name: "GA - The Phoenix at Lake Lanier - MC - FF&E", quotes: ["664"] }];
  assert.equal(pick("The Phoenix at Lake Lanier MC FFE Presentation Rev. 1 7-2-26.pdf", four), "mcffe");
  assert.equal(pick("Phoenix AL FFE Presentation.pdf", four), "alffe");
  assert.equal(pick("Phoenix FFE Presentation.pdf", four), null);
  assert.equal(pick("SBD Agreement.pdf", four), null);
});

test("files in a shared folder wait for staff", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, { MONGODB_URI: mongo.getUri(), SHAREPOINT_TENANT_ID: "tenant", SHAREPOINT_CLIENT_ID: "app", SHAREPOINT_CLIENT_SECRET: "fake-for-tests" });
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const { syncChangedFiles, checkedProjectFolder, folderIndex } = require("../lib/sharepoint/auto.ts");
  const { decideFiles, reviewFiles } = require("../lib/sharepoint/shared.ts");
  const { visibleDocuments } = require("../lib/portal/visibility.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });
  const c = await collections(), staff = { id: "s", email: "staff@example.test", memberships: [] };
  const ROOT = "/sites/SBDFiles/Shared Documents/Comm - Remodels/ReNew REIT/Phoenix at Lake Lanier";
  put("lib", null, LIBRARY); put("renew", "lib", "ReNew REIT"); put("harbor", "renew", "Harbor House");
  put("lanier", "renew", "Phoenix at Lake Lanier"); put("quotes", "lanier", "Quotes"); put("carpet", "lanier", "Carpet and Paint");
  put("q816", "quotes", "Quote 816.pdf", pdf("816")); put("q689", "quotes", "Quote 689.pdf", pdf("689"));
  put("plan", "carpet", "Floor Plan.pdf", pdf("plan")); put("both", "lanier", "AL MC FFE Presentation.pdf", pdf("both"));
  put("hp", "harbor", "Harbor Presentation.pdf", pdf("harbor"));
  await c.organizations.insertMany([{ _id: "renew", name: "ReNew REIT", type: "company", active: true }, { _id: "other", name: "Other Living", type: "company", active: true }]);
  const project = (_id, name, extra = {}) => ({ _id, companyId: "renew", operatorId: "renew", name, scopes: [], documents: [], version: 1, archived: false, smartsheet: { rowId: 1 }, ...extra });
  await c.projects.insertMany([
    project("cab", "GA - The Phoenix at Lake Lanier - MC BuiltIn Cabinet", { request: { quoteReference: "816" } }),
    project("fee", "GA - The Phoenix at Lake Lanier -AL - (Design Fee - Carpet, Paint)"),
    project("main", "The Phoenix at Lake Lanier", { scopes: [{ code: "AL", quote: "689", approval: "Approved", revision: 1 }] }),
    project("harbor", "Harbor House"),
  ]);
  const get = (id) => c.projects.findOne({ _id: id });
  const names = async (id) => (await get(id)).documents.filter((doc) => !doc.historical).map((doc) => doc.name).sort();
  const review = async (id) => Object.fromEntries((await reviewFiles(await get(id), ROOT, await folderIndex())).files.map((file) => [file.name, file.state]));
  const decide = async (id, choice, items) => decideFiles(id, ROOT, await folderIndex(), items, choice, staff);
  const file = (path) => ({ path: `${ROOT}/${path}`, kind: "file" }), folder = (path) => ({ path: `${ROOT}/${path}`, kind: "folder" });

  await t.test("nothing arrives before approval, and a project alone in its folder is unaffected", async () => {
    await syncChangedFiles();
    for (const id of ["cab", "fee", "main"]) assert.deepEqual([await names(id), (await get(id)).filesSync.error], [[], ""], id);
    assert.deepEqual(await names("harbor"), ["Harbor Presentation.pdf"]);
    assert.equal((await reviewFiles(await get("harbor"), ROOT.replace("Phoenix at Lake Lanier", "Harbor House"), await folderIndex())).shared.length, 0);
    assert.deepEqual(await review("cab"), { "Quote 816.pdf": "waiting", "Quote 689.pdf": "elsewhere", "Floor Plan.pdf": "elsewhere", "AL MC FFE Presentation.pdf": "waiting" });
    assert.deepEqual([(await get("cab")).filesSync.waiting, (await get("fee")).filesSync.waiting, (await get("main")).filesSync.waiting], [2, 2, 2]);
  });
  await t.test("an approved file arrives with the next check, in that project only, and settles it for the others", async () => {
    await decide("cab", "approved", [file("Quotes/Quote 816.pdf"), file("AL MC FFE Presentation.pdf")]);
    assert.equal((await review("fee"))["AL MC FFE Presentation.pdf"], "elsewhere");
    assert.deepEqual([(await get("cab")).filesSync.waiting, (await get("fee")).filesSync.waiting, (await get("main")).filesSync.waiting], [0, 1, 1]);
    await syncChangedFiles();
    assert.deepEqual(await names("cab"), ["AL MC FFE Presentation.pdf", "Quote 816.pdf"]);
    assert.deepEqual([await names("fee"), await names("main")], [[], []]);
    assert.deepEqual(visibleDocuments((await get("cab")).documents, false).map((doc) => doc.name), ["AL MC FFE Presentation.pdf"], "clients don't see the quote");
  });
  await t.test("an approved folder brings in files added later, and one file in it can still be rejected", async () => {
    await decide("fee", "approved", [folder("Carpet and Paint")]);
    await syncChangedFiles();
    assert.deepEqual(await names("fee"), ["Floor Plan.pdf"]);
    changes = [put("spec", "carpet", "Paint Schedule.pdf", pdf("spec")), put("draw", "carpet", "Drawing.pdf", pdf("draw"))];
    await decide("fee", "rejected", [file("Carpet and Paint/Drawing.pdf")]);
    await syncChangedFiles();
    assert.deepEqual(await names("fee"), ["Floor Plan.pdf", "Paint Schedule.pdf"]);
    assert.equal((await review("fee"))["Drawing.pdf"], "rejected");
  });
  await t.test("rejecting hides a copy already here, approving brings it back, and a folder decision replaces those inside it", async () => {
    await decide("fee", "rejected", [folder("Carpet and Paint")]);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false), []);
    assert.deepEqual([(await review("fee"))["Floor Plan.pdf"], (await review("fee"))["Paint Schedule.pdf"]], ["rejected", "rejected"]);
    await decide("fee", "approved", [folder("Carpet and Paint")]);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false).map((doc) => doc.name).sort(), ["Floor Plan.pdf", "Paint Schedule.pdf"]);
    assert.equal((await review("fee"))["Drawing.pdf"], "approved");
  });
  await t.test("a quote the client already has can't be rejected, and nothing is half-done", async () => {
    await c.projects.updateOne({ _id: "cab" }, { $set: { scopes: [{ code: "MC", quote: "816", approval: "Approved", revision: 1, documentId: (await get("cab")).documents.find((doc) => doc.category === "Quotes").id }] } });
    const before = await get("cab");
    await assert.rejects(decide("cab", "rejected", [file("AL MC FFE Presentation.pdf"), file("Quotes/Quote 816.pdf")]), /sent to the client as quote 816/);
    assert.deepEqual(await get("cab"), before);
    assert.equal((await review("cab"))["Quote 816.pdf"], "approved");
  });
  await t.test("a copy from before that looks like another project's waits, and is not updated", async () => {
    const [plan] = (await get("fee")).documents.filter((doc) => doc.name === "Floor Plan.pdf");
    await c.projects.updateOne({ _id: "main" }, { $set: { documents: [{ ...plan, id: "old-copy" }] } });
    assert.equal((await review("main"))["Floor Plan.pdf"], "waiting");
    changes = [put("plan", "carpet", "Floor Plan.pdf", pdf("plan v2"))];
    await syncChangedFiles();
    assert.equal((await get("main")).documents.length, 1);
    assert.equal((await get("fee")).documents.filter((doc) => doc.name === "Floor Plan.pdf").length, 2, "the project it was approved for gets the new version");
  });
  await t.test("another client's project can never use the folder", async () => {
    const stranger = project("stranger", "The Phoenix at Lake Lanier", { companyId: "other", operatorId: "other" });
    const url = (await get("cab")).filesFolder;
    await assert.rejects(checkedProjectFolder(stranger, url), /must match this project and its owner/);
    // Even if the owner's name were similar enough to match the folder.
    await c.organizations.insertOne({ _id: "twin", name: "Renew REIT Partners", type: "company", active: true });
    await assert.rejects(checkedProjectFolder({ ...stranger, companyId: "twin" }, url), /another client's project/);
    await c.projects.insertOne({ ...stranger, companyId: "twin" });
    const { shared } = await reviewFiles(await get("cab"), ROOT, await folderIndex());
    assert.deepEqual(shared.map((other) => other.id).sort(), ["fee", "main"]);
  });
});
