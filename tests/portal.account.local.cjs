// The account settings page's actions, through the real route and an in-memory database. Brevo is stood in for.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const ts = require("typescript");
const bcrypt = require("bcryptjs");
const { MongoMemoryReplSet } = require(path.join(os.tmpdir(), "sbd-portal-test-tools", "node_modules", "mongodb-memory-server"));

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
let mail = [], brevoDown = false;
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  if (String(url) !== "https://api.brevo.com/v3/smtp/email") return realFetch(url, init);
  if (brevoDown) return new Response("{}", { status: 503 });
  mail.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ messageId: "test" }), { status: 201 });
};

test("account settings", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    MONGODB_URI: mongo.getUri(), BREVO_API_KEY: "fake-key-for-tests",
    SBD_ADMIN_ORIGIN: "https://seniorbydesign.com", SBD_PORTAL_ORIGIN: "https://clients.seniorbydesign.com",
  });
  const { getUsersCollection } = require("../lib/db.ts");
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const { teamRecipients, projectClients, wanting } = require("../lib/portal/notifications.ts");
  const route = require("../app/api/account/route.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });

  const users = await getUsersCollection(), c = await collections();
  const add = async (email, extra = {}) => (await users.insertOne({ email, password: bcrypt.hashSync("right-password", 4), role: "external", emailVerifiedAt: new Date(), sessionVersion: 0, ...extra })).insertedId;
  const as = async (_id) => { const user = _id && await users.findOne({ _id }); session = user ? { user: { id: _id.toString(), sessionVersion: user.sessionVersion } } : null; };
  const post = async (action, data = {}) => {
    const response = await route.POST(new Request("https://seniorbydesign.com/api/account", {
      method: "POST", headers: { origin: "https://seniorbydesign.com", "content-type": "application/json" }, body: JSON.stringify({ action, ...data }),
    }));
    return { status: response.status, ...await response.json() };
  };
  const link = () => mail.at(-1).textContent.match(/accept#([a-f0-9]{64})/)[1];
  const ask = (email, currentPassword = "right-password") => post("change-email", { email, currentPassword });

  const client = await add("jo@owner.test"), staff = await add("team@sbd.test", { role: "team", portalAccess: true });
  const web = await add("web@sbd.test", { role: "team" });
  // One of the first administrators, who are known by their address.
  const boss = await add("glenn@sbdid.com", { role: "admin", portalAccess: true });
  await c.organizations.insertMany([{ _id: "company:a", name: "Owner A", type: "company", active: true }, { _id: "operator:b", name: "Operator B", type: "operator", active: true }]);
  const member = (organizationId, extra) => ({ _id: `${client}:${organizationId}`, userId: client.toString(), email: "jo@owner.test", organizationId, active: true, ...extra });
  await c.memberships.insertMany([member("company:a", { role: "admin" }), member("operator:b", { role: "member", projectIds: ["p"] })]);
  const project = { _id: "p", companyId: "company:a", operatorId: "operator:b", archived: false, manuallyCreated: true };

  await t.test("each person sees their own details, access and email choices", async () => {
    await as(client);
    let me = await post("me");
    assert.deepEqual(me.access, [{ name: "Operator B", role: "Member", projects: "1 project" }, { name: "Owner A", role: "Administrator", projects: "All projects" }]);
    assert.deepEqual(me.emails, { updates: true, files: true });
    assert.equal(me.password, undefined);
    await as(staff);
    assert.deepEqual((await post("me")).emails, { activity: true });
    await as(web);
    me = await post("me");
    assert.deepEqual(me.emails, {});
    assert.equal(me.access[0].projects, "Website only");
    await as(null);
    for (const action of ["me", "email-choice", "sign-out-everywhere", "cancel-email-change", "update-profile"]) assert.equal((await post(action)).status, 401);
  });

  await t.test("a new address is used only after its link is opened", async () => {
    await as(client);
    assert.equal((await ask("new@owner.test", "wrong")).status, 400);
    assert.equal((await ask("TEAM@sbd.test")).status, 409);
    assert.equal(mail.length, 0);
    assert.equal((await ask("new@owner.test")).status, 200);
    assert.deepEqual(mail.at(-1).to, [{ email: "new@owner.test" }]);
    assert.equal((await users.findOne({ _id: client })).email, "jo@owner.test");
    assert.equal((await post("me")).pendingEmail, "new@owner.test");
    const token = link();
    // The link is not an invitation or a password reset.
    assert.equal((await post("accept", { token, password: "another-password", fullName: "X", position: "Y" })).status, 400);
    assert.deepEqual(await post("inspect", { token }), { status: 200, invitation: false, newEmail: "new@owner.test" });
    session = null; // It may be opened on another device.
    assert.equal((await post("confirm-email", { token })).status, 200);
    const user = await users.findOne({ _id: client });
    assert.equal(user.email, "new@owner.test");
    assert.equal(user.sessionVersion, 1);
    assert.equal(await c.memberships.countDocuments({ userId: client.toString(), email: "new@owner.test" }), 2);
    assert.deepEqual(mail.at(-1).to, [{ email: "jo@owner.test" }]);
    assert.match(mail.at(-1).textContent, /now uses new@owner\.test/);
    assert.equal((await post("confirm-email", { token })).status, 400);
    assert.deepEqual((await projectClients(project)).map((x) => x.email), ["new@owner.test"]);
  });

  await t.test("a pending change ends when it is cancelled, replaced, or the account is secured", async () => {
    await as(client);
    await ask("one@owner.test"); const one = link();
    await ask("two@owner.test"); const two = link();
    assert.equal((await post("confirm-email", { token: one })).status, 400);
    await post("cancel-email-change");
    assert.equal((await post("me")).pendingEmail, "");
    assert.equal((await post("confirm-email", { token: two })).status, 400);
    await ask("three@owner.test"); const three = link();
    await post("sign-out-everywhere");
    assert.equal((await post("me")).status, 401);
    assert.equal((await post("confirm-email", { token: three })).status, 400);
    assert.equal((await users.findOne({ _id: client })).email, "new@owner.test");
  });

  await t.test("an address taken while the link was waiting is refused", async () => {
    await as(web);
    await ask("shared@sbd.test"); const token = link();
    const other = await add("shared@sbd.test");
    assert.equal((await post("confirm-email", { token })).status, 409);
    assert.equal((await users.findOne({ _id: web })).email, "web@sbd.test");
    await users.deleteOne({ _id: other });
  });

  await t.test("a failed email changes nothing and leaves nothing waiting", async () => {
    await as(web);
    brevoDown = true;
    assert.equal((await ask("later@sbd.test")).status, 503);
    brevoDown = false;
    assert.equal((await post("me")).pendingEmail, "");
  });

  await t.test("a first administrator keeps the role with a new address", async () => {
    await as(boss);
    await ask("glenn@new.test");
    await post("confirm-email", { token: link() });
    await as(boss);
    assert.equal((await post("me")).access[0].role, "Administrator");
  });

  await t.test("turned-off emails are not sent, and only your own kinds can be changed", async () => {
    await as(client);
    assert.equal((await post("email-choice", { choice: "activity", on: false })).status, 400);
    assert.equal((await post("email-choice", { choice: "files", on: "no" })).status, 400);
    assert.equal((await post("email-choice", { choice: "files", on: false })).status, 200);
    const people = await projectClients(project);
    assert.deepEqual([wanting(people, "updates"), wanting(people, "files")], [["new@owner.test"], []]);
    // Quotes to approve use this list whole, whatever is turned off.
    assert.deepEqual(people.map((x) => [x.email, x.canApprove]), [["new@owner.test", true]]);
    await post("email-choice", { choice: "files", on: true });
    assert.deepEqual(wanting(await projectClients(project), "files"), ["new@owner.test"]);
    await as(staff);
    await post("email-choice", { choice: "activity", on: false });
    assert.deepEqual(await teamRecipients(), ["glenn@new.test"]);
  });
});
