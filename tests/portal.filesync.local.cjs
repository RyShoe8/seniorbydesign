// The every-minute file check: it reads only the projects whose folders changed, and never twice at once.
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

test("every-minute file check", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, { MONGODB_URI: mongo.getUri(), SHAREPOINT_TENANT_ID: "tenant", SHAREPOINT_CLIENT_ID: "app", SHAREPOINT_CLIENT_SECRET: "fake-for-tests" });
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const { syncChangedFiles, syncAllFiles } = require("../lib/sharepoint/auto.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });
  const c = await collections(), store = c.db.collection("portalFileIndex");
  put("lib", null, LIBRARY); put("renew", "lib", "ReNew REIT");
  put("lanier", "renew", "Phoenix at Lake Lanier"); put("lanierQuotes", "lanier", "Quotes");
  put("harbor", "renew", "Harbor House"); put("q1", "lanierQuotes", "Lanier Quote 1.pdf", pdf("one"));
  await c.organizations.insertOne({ _id: "org1", name: "ReNew REIT", type: "company", active: true });
  const project = (_id, name) => ({ _id, companyId: "org1", operatorId: "org1", name, scopes: [], documents: [], version: 1, archived: false, smartsheet: { rowId: 1 } });
  await c.projects.insertMany([project("lanier", "Phoenix at Lake Lanier"), project("harbor", "Harbor House"), project("cedar", "Cedar Grove")]);
  const run = async () => { calls = []; const result = await syncChangedFiles(); return result.results.map((r) => r.project).sort(); };
  const names = async (id) => (await c.projects.findOne({ _id: id })).documents.map((doc) => doc.name).sort();

  await t.test("the first run reads every project, and quotes arrive hidden with the other files", async () => {
    assert.deepEqual(await run(), ["Cedar Grove", "Harbor House", "Phoenix at Lake Lanier"]);
    const [quote] = (await c.projects.findOne({ _id: "lanier" })).documents;
    assert.equal(quote.category, "Quotes"); assert.equal(quote.hidden, true);
  });
  await t.test("nothing changed: one small request and no folder is read", async () => {
    assert.deepEqual(await run(), []);
    assert.equal(calls.filter((route) => !route.startsWith("sites/")).length, 1);
  });
  await t.test("a new quote brings in only its own project", async () => {
    changes = [put("q2", "lanierQuotes", "Lanier AL Quote 2.pdf", pdf("two"))];
    assert.deepEqual(await run(), ["Phoenix at Lake Lanier"]);
    assert.deepEqual(await names("lanier"), ["Lanier AL Quote 2.pdf", "Lanier Quote 1.pdf"]);
    assert.deepEqual(await run(), []);
  });
  await t.test("photos and Office lock files don't cause a check", async () => {
    changes = [put("img", "lanier", "Lobby.jpg", pdf("x")), put("lock", "lanier", "~$Quote.docx", pdf("x"))];
    assert.deepEqual(await run(), []);
  });
  await t.test("a folder created later is matched to its project", async () => {
    put("cedar", "renew", "Cedar Grove");
    changes = ["cedar", put("cq", "cedar", "Cedar Quote.pdf", pdf("cedar"))];
    assert.deepEqual(await run(), ["Cedar Grove"]);
    assert.deepEqual(await names("cedar"), ["Cedar Quote.pdf"]);
  });
  await t.test("a full batch carries on in the next run", async () => {
    changes = [put("h1", "harbor", "Harbor AL Quote.pdf", pdf("h1")), put("h2", "harbor", "Harbor MC Quote.pdf", pdf("h2"))];
    await syncChangedFiles({ files: 1 });
    assert.equal((await names("harbor")).length, 1);
    assert.deepEqual(await run(), ["Harbor House"]);
    assert.equal((await names("harbor")).length, 2);
  });
  await t.test("two runs never overlap", async () => {
    let release; hold = new Promise((resolve) => { release = resolve; });
    const first = syncChangedFiles();
    while (!(await store.findOne({ _id: "state" })).lockedUntil) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal((await syncChangedFiles()).running, true);
    await assert.rejects(syncAllFiles(), /already running/);
    release(); hold = null; await first;
    assert.equal((await store.findOne({ _id: "state" })).lockedUntil, undefined);
  });
  await t.test("when Microsoft asks to slow down, it waits and then picks up where it was", async () => {
    changes = [put("q3", "lanierQuotes", "Lanier MC Quote 3.pdf", pdf("three"))];
    failure = { when: /children/, status: 429, headers: { "retry-after": "120" } };
    await run();
    assert.equal((await c.projects.findOne({ _id: "lanier" })).filesSync.error, "");
    failure = null;
    await run(); assert.equal(calls.length, 0);
    await store.updateOne({ _id: "state" }, { $set: { retryAt: new Date(0) } });
    assert.deepEqual(await run(), ["Phoenix at Lake Lanier"]);
    assert.equal((await names("lanier")).length, 3);
  });
  await t.test("an expired change list starts again with every project", async () => {
    failure = { when: /token=next/, status: 410 };
    assert.equal((await run()).length, 3);
    failure = null;
  });
});
