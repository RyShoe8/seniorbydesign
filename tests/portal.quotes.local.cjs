// Uploading a quote: it joins the list hidden, and is added to the project's SharePoint folder without replacing anything.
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
let session = null, uploads = {}, stored = {};
const stubs = {
  "next-auth": { getServerSession: async () => session },
  "@/lib/portal/file-store": {
    takeUpload: async (key) => ({ bytes: uploads[key], discard: async () => {} }), uploadToken: () => "t", isStored: () => true,
    storeFile: async (bytes, hash) => { stored[`blob:${hash}`] = bytes; return `blob:${hash}`; },
    openFile: async (id) => stored[id] && { stream: new Response(stored[id]).body, size: stored[id].length },
  },
};
const load = Module._load;
Module._load = function (id, parent, main) {
  if (stubs[id]) return stubs[id];
  if (/portal\/file-store$|^\.\/file-store$/.test(id)) return stubs["@/lib/portal/file-store"];
  return load.call(this, id, parent, main);
};
for (const extension of [".ts", ".tsx"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => stubs[id] || nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};

const puts = [];
let allowed = false;
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes("login.microsoftonline.com")) return Response.json({ access_token: "token" });
  if (!url.startsWith("https://graph.microsoft.com/")) return realFetch(url, init);
  if (init.method === "PUT") {
    if (!allowed) return Response.json({ error: { code: "accessDenied" } }, { status: 403 });
    puts.push(url);
    return Response.json({ id: `file${puts.length}`, name: puts.length === 1 ? "Quote 747.pdf" : "Quote 747 1.pdf", eTag: `e${puts.length}` });
  }
  if (url.includes("/children")) return Response.json({ value: [{ id: "photos", name: "Photos", folder: {} }, { id: "quotes", name: "Quotes", folder: {} }] });
  return Response.json({ id: url.includes("root:") ? "folder" : url.endsWith("/drive") ? "drive" : "site" });
};

test("quote uploads", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    MONGODB_URI: mongo.getUri(), SBD_ADMIN_ORIGIN: "https://seniorbydesign.com", SBD_PORTAL_ORIGIN: "https://clients.seniorbydesign.com",
    SHAREPOINT_TENANT_ID: "tenant", SHAREPOINT_CLIENT_ID: "app", SHAREPOINT_CLIENT_SECRET: "fake-for-tests",
  });
  const { getUsersCollection } = require("../lib/db.ts");
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const route = require("../app/api/portal/quotes/route.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });
  const users = await getUsersCollection(), c = await collections();
  const add = async (email, extra) => (await users.insertOne({ email, emailVerifiedAt: new Date(), sessionVersion: 0, ...extra })).insertedId.toString();
  const staff = await add("team@sbd.test", { role: "team", portalAccess: true }), client = await add("boss@owner.test", { role: "external" });
  await c.organizations.insertOne({ _id: "org1", name: "ReNew REIT", type: "company", active: true });
  await c.memberships.insertOne({ _id: "m", userId: client, email: "boss@owner.test", organizationId: "org1", role: "admin", active: true });
  await c.projects.insertOne({ _id: "p1", companyId: "org1", operatorId: "org2", name: "Phoenix at Lake Lanier", scopes: [], documents: [], version: 1, archived: false,
    filesFolder: "https://seniorbydesign.sharepoint.com/sites/SBDFiles/Shared%20Documents/Comm%20-%20Remodels/ReNew%20REIT/Phoenix%20at%20Lake%20Lanier" });
  const send = async (as, data) => {
    session = { user: { id: as, sessionVersion: 0 } };
    const response = await route.POST(new Request("https://seniorbydesign.com/api/portal/quotes", { method: "POST", headers: { origin: "https://seniorbydesign.com", "content-type": "application/json" }, body: JSON.stringify({ projectId: "p1", ...data }) }));
    return { status: response.status, value: await response.json() };
  };
  const docs = async () => (await c.projects.findOne({ _id: "p1" })).documents;
  uploads = { a: Buffer.from("%PDF-1.7 one"), b: Buffer.from("%PDF-1.7 two"), bad: Buffer.from("not a pdf") };

  await t.test("clients can't upload, and only readable quote files are taken", async () => {
    assert.equal((await send(client, { action: "upload", pathname: "a", name: "Quote 747.pdf" })).status, 403);
    assert.equal((await send(staff, { action: "upload", pathname: "a", name: "Quote.exe" })).status, 415);
    assert.equal((await send(staff, { action: "upload", pathname: "bad", name: "Quote.pdf" })).status, 415);
    assert.equal((await docs()).length, 0);
  });
  await t.test("without write access the upload is kept in the portal and says so", async () => {
    const { status, value } = await send(staff, { action: "upload", pathname: "a", name: "Quote 747.pdf" });
    assert.equal(status, 200, JSON.stringify(value));
    assert.equal(value.savedToSharePoint, false);
    assert.match(value.problem, /write access/);
    const [doc] = await docs();
    assert.deepEqual([doc.category, doc.hidden, doc.sharepointPending], ["Quotes", true, true]);
    assert.equal((await send(staff, { action: "upload", pathname: "a", name: "Again.pdf" })).status, 409, "the same file is not listed twice");
  });
  await t.test("once access is granted it can be saved, into the Quotes folder, never over another file", async () => {
    allowed = true;
    assert.equal((await send(staff, { action: "save-to-sharepoint", documentId: (await docs())[0].id })).status, 200);
    let list = await docs();
    assert.equal(list[0].sharepointPending, undefined);
    assert.equal(decodeURIComponent(new URL(list[0].url).pathname).split("/").slice(-3).join("/"), "Phoenix at Lake Lanier/Quotes/Quote 747.pdf");
    assert.match(puts[0], /items\/quotes:\/Quote%20747\.pdf:\/content\?@microsoft\.graph\.conflictBehavior=rename/);
    const { value } = await send(staff, { action: "upload", pathname: "b", name: "Quote 747.pdf" });
    assert.equal(value.savedToSharePoint, true, JSON.stringify(value));
    list = await docs();
    assert.deepEqual(list.map((doc) => [doc.name, doc.historical]), [["Quote 747.pdf", false], ["Quote 747 1.pdf", false]]);
    // The next SharePoint check recognizes both, so neither is added again.
    const { planFiles } = require("../lib/sharepoint/files.ts");
    assert.equal(planFiles(list, list.map((doc) => ({ name: doc.name, url: doc.url, category: "Quotes", reason: "", eTag: doc.sourceETag }))).ingest.length, 0);
  });
  await t.test("a quote sent before it was saved is still offered for saving", async () => {
    const { quoteFiles } = require("../lib/portal/quotes.ts");
    const sent = { id: "q1", category: "Quotes", historical: false, sharepointPending: true };
    const lists = (doc) => { const { ready, unsaved } = quoteFiles({ documents: [doc], scopes: [{ documentId: "q1" }] }); return [ready.length, unsaved.length]; };
    assert.deepEqual(lists(sent), [0, 1]);
    assert.deepEqual(lists({ ...sent, id: "q2" }), [1, 0], "one not sent yet is only listed with the files to send");
    assert.deepEqual(lists({ ...sent, sharepointPending: undefined }), [0, 0]);
  });
});
