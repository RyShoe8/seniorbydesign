// Deleting staff and sending password resets, against a real (in-memory) database.
// Sign-in is stood in for by a fake session; emails are caught before they leave.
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

const sent = [];
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  if (String(url) === "https://api.brevo.com/v3/smtp/email") {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ messageId: "test" }), { status: 201, headers: { "content-type": "application/json" } });
  }
  return realFetch(url, init);
};

const ORIGIN = "https://seniorbydesign.com";
const call = (handler, method, body, extra) =>
  handler(
    new Request(`${ORIGIN}/api/admin/users`, {
      method,
      headers: { origin: ORIGIN, "content-type": "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
    }),
    extra,
  );

test("staff delete and password reset", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  process.env.MONGODB_URI = mongo.getUri();
  process.env.SBD_ADMIN_ORIGIN = ORIGIN;
  process.env.BREVO_API_KEY = "fake-key-for-tests";
  const { getUsersCollection } = require("../lib/db.ts");
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const usersRoute = require("../app/api/admin/users/route.ts");
  const deleteRoute = require("../app/api/admin/users/[id]/route.ts");
  const { currentActor } = require("../lib/portal/server.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });

  const users = await getUsersCollection();
  const { db, memberships } = await collections();
  const add = async (email, role, extra = {}) =>
    (await users.insertOne({ email, role, password: "hash-not-real", sessionVersion: 0, createdAt: new Date(), ...extra })).insertedId;
  const ryan = await add("ryanschumacher@themediashop.co", "admin");
  const admin = await add("admin@example.test", "admin", { adminGranted: true });
  const team = await add("team@example.test", "team", { fullName: "Pat Team" });
  const off = await add("off@example.test", "team", { disabled: true });
  const client = await add("client@example.test", "external");
  const signIn = (id) => { session = { user: { id: id.toString(), sessionVersion: 0 } }; };
  const del = (id) => deleteRoute.DELETE(new Request(`${ORIGIN}/api/admin/users/${id}`, { method: "DELETE", headers: { origin: ORIGIN } }), { params: { id: id.toString() } });
  const result = async (response) => ({ status: response.status, body: await response.json() });

  await t.test("a team member can do neither", async () => {
    signIn(team);
    assert.equal((await del(off)).status, 403);
    assert.equal((await call(usersRoute.POST, "POST", { action: "reset", id: off.toString() })).status, 403);
  });

  await t.test("an administrator sends a reset; the email names them and lasts a day", async () => {
    signIn(admin);
    const r = await result(await call(usersRoute.POST, "POST", { action: "reset", id: team.toString() }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(r.body.message, /team@example\.test/);
    const mail = sent.at(-1);
    assert.deepEqual(mail.to, [{ email: "team@example.test" }]);
    assert.match(mail.htmlContent, /admin@example\.test sent you a link/);
    assert.match(mail.htmlContent, /expires in 24 hours/);
    const token = await db.collection("accountTokens").findOne({ email: "team@example.test", kind: "reset" });
    const hours = (token.expiresAt - token.createdAt) / 3600000;
    assert.ok(hours > 23.9 && hours < 24.1, `expires in ${hours} hours`);
    assert.equal((await users.findOne({ _id: team })).password, "hash-not-real", "the password itself is untouched");
  });

  await t.test("no reset for a disabled account or a client account", async () => {
    signIn(admin);
    assert.equal((await call(usersRoute.POST, "POST", { action: "reset", id: off.toString() })).status, 400);
    assert.equal((await call(usersRoute.POST, "POST", { action: "reset", id: client.toString() })).status, 404);
  });

  await t.test("protected accounts, your own account and client accounts can't be deleted", async () => {
    signIn(admin);
    assert.equal((await del(ryan)).status, 400);
    assert.equal((await del(admin)).status, 400);
    assert.equal((await del(client)).status, 404);
    assert.equal(await users.countDocuments(), 5);
  });

  await t.test("deleting removes sign-in, keeps a password-free record, and stops open links", async () => {
    await memberships.insertOne({ _id: `${team}:org1`, userId: team.toString(), organizationId: "org1", role: "member", active: true, email: "team@example.test" });
    signIn(admin);
    const r = await result(await del(team));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(await users.findOne({ _id: team }), null);
    const record = await db.collection("deletedUsers").findOne({ userId: team.toString() });
    assert.equal(record.email, "team@example.test");
    assert.equal(record.fullName, "Pat Team");
    assert.equal(record.deletedBy, "admin@example.test");
    assert.equal(record.password, undefined, "no password is kept");
    assert.equal(await db.collection("accountTokens").countDocuments({ email: "team@example.test", revoked: { $ne: true } }), 0);
    assert.equal((await memberships.findOne({ userId: team.toString() })).active, false);
    signIn(team);
    assert.equal(await currentActor(), null, "their existing sign-in no longer works");
    signIn(admin);
    assert.equal((await del(team)).status, 404, "deleting twice is a clean not-found");
  });

  await t.test("the deleted email can be invited again", async () => {
    signIn(admin);
    const r = await result(await call(usersRoute.POST, "POST", { email: "team@example.test" }));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(sent.at(-1).subject, /staff workspace/);
  });

  await t.test("requests from another site are refused", async () => {
    signIn(admin);
    const response = await deleteRoute.DELETE(new Request(`${ORIGIN}/api/admin/users/${off}`, { method: "DELETE", headers: { origin: "https://evil.example" } }), { params: { id: off.toString() } });
    assert.equal(response.status, 403);
    assert.ok(await users.findOne({ _id: off }));
  });
});
