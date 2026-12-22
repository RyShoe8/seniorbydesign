// Who is emailed about what, through the real routes and an in-memory database. Brevo is stood in for.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const ts = require("typescript");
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
  if (brevoDown) return new Response(JSON.stringify({ message: "down" }), { status: 503 });
  mail.push(JSON.parse(init.body));
  return new Response(JSON.stringify({ messageId: "test" }), { status: 201 });
};
const taken = () => { const batch = mail.map((m) => ({ to: m.to.map((t) => t.email).join(), subject: m.subject, text: m.textContent, html: m.htmlContent, replyTo: m.replyTo?.email })); mail = []; return batch.sort((a, b) => a.to.localeCompare(b.to)); };

test("portal emails", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    MONGODB_URI: mongo.getUri(), BREVO_API_KEY: "fake-key-for-tests", CRON_SECRET: "cron-test",
    SBD_ADMIN_ORIGIN: "https://seniorbydesign.com", SBD_PORTAL_ORIGIN: "https://clients.seniorbydesign.com",
  });
  delete process.env.PORTAL_CLIENT_EMAILS;
  const { getUsersCollection } = require("../lib/db.ts");
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const workflowRoute = require("../app/api/portal/workflow/route.ts");
  const manageRoute = require("../app/api/portal/manage-project/route.ts");
  const cronRoute = require("../app/api/portal/notifications/route.ts");
  const { announceSharedItems } = require("../lib/portal/client-updates.ts");
  const { teamRecipients } = require("../lib/portal/notifications.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });

  const users = await getUsersCollection(), c = await collections(), queue = c.db.collection("portalNotifications");
  const add = async (email, extra = {}) => (await users.insertOne({ email, role: "external", emailVerifiedAt: new Date(), sessionVersion: 0, ...extra })).insertedId.toString();
  const staff = await add("team@sbd.test", { role: "team", portalAccess: true });
  await add("Two@sbd.test", { role: "admin", portalAccess: true });
  await add("website-only@sbd.test", { role: "team" });
  await add("left@sbd.test", { role: "team", portalAccess: true, disabled: true });
  await add("odd-client@owner.test", { portalAccess: true });
  const boss = await add("boss@owner.test"), viewer = await add("viewer@owner.test"), operator = await add("op@operator.test");
  const scoped = await add("scoped@owner.test"), off = await add("off@owner.test", { disabled: true }), unverified = await add("new@owner.test", { emailVerifiedAt: null });
  await c.organizations.insertMany([{ _id: "org1", name: "Owner Co", type: "company", active: true }, { _id: "org2", name: "Operator Co", type: "operator", active: true }]);
  const member = (userId, email, organizationId, role, extra = {}) => ({ _id: `${userId}:${organizationId}`, userId, email, organizationId, role, active: true, ...extra });
  await c.memberships.insertMany([
    member(boss, "boss@owner.test", "org1", "admin"), member(viewer, "viewer@owner.test", "org1", "member"),
    member(operator, "op@operator.test", "org2", "admin"), member(scoped, "scoped@owner.test", "org1", "admin", { projectIds: ["other"] }),
    member(off, "off@owner.test", "org1", "admin"), member(unverified, "new@owner.test", "org1", "admin"),
  ]);
  await c.projects.insertOne({
    _id: "p1", sourceId: "p1", companyId: "org1", operatorId: "org2", name: "The <Phoenix>", location: "Dallas", address: "1 Main", summary: "",
    scopes: [{ code: "AL", label: "Assisted living", quote: "747", approval: "Needs Approval", revision: 1 }],
    documents: [{ id: "q1", name: "Quote 747.pdf", url: "https://seniorbydesign.sharepoint.com/q.pdf", category: "Quotes", historical: false }],
    payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date(),
  });
  // Left over from before anything was ever sent.
  await queue.insertOne({ eventId: "old", projectId: "p1", action: "status", state: "pending", createdAt: new Date(0) });

  const project = () => c.projects.findOne({ _id: "p1" });
  const send = async (handler, body) => {
    const response = await handler(new Request("https://seniorbydesign.com/api/portal/x", { method: "POST", headers: { origin: "https://seniorbydesign.com", "content-type": "application/json" }, body: JSON.stringify(body) }));
    const value = await response.json();
    assert.equal(response.status, 200, JSON.stringify(value));
    return value;
  };
  const act = async (as, action, extra = {}) => { session = { user: { id: as, sessionVersion: 0 } }; return send(workflowRoute.POST, { projectId: "p1", version: (await project()).version, eventId: randomUUID(), action, ...extra }); };
  const cron = (secret = "cron-test") => cronRoute.GET(new Request("https://seniorbydesign.com/api/portal/notifications", { headers: { authorization: `Bearer ${secret}` } }));

  await t.test("a client's request goes to the team and is acknowledged to that client only", async () => {
    await act(boss, "submit-request", { summary: "Refresh the lobby", type: "Remodel" });
    const [ack, team, ...rest] = taken();
    assert.equal(rest.length, 0);
    assert.equal(ack.to, "boss@owner.test");
    assert.match(ack.subject, /We received your request/);
    assert.equal(team.to, "team@sbd.test,two@sbd.test");
    assert.equal(team.replyTo, "boss@owner.test");
    assert.match(team.text, /boss@owner\.test from Owner Co/);
    assert.match(team.text, /Refresh the lobby/);
    assert.match(team.text, /https:\/\/seniorbydesign\.com\/portal\/projects\/p1/);
    assert.match(team.html, /The &lt;Phoenix&gt;/);
    assert.equal((await project()).clientNotified.stage, "New Request");
  });

  await t.test("a published quote goes only to people who can approve it", async () => {
    const { emailed } = await act(staff, "send-quote", { quote: "747", code: "AL", documentId: "q1", note: "Lobby chairs are included" });
    assert.equal(emailed, 1);
    const sent = taken();
    assert.deepEqual(sent.map((m) => m.to), ["boss@owner.test"]);
    assert.match(sent[0].subject, /Quote 747 is ready for your review/);
    assert.match(sent[0].text, /https:\/\/clients\.seniorbydesign\.com\/portal\/projects\/p1/);
    assert.match(sent[0].text, /projects\/p1#quotes/);
    assert.match(sent[0].text, /Message from SBD: Lobby chairs are included/);
    assert.match(sent[0].text, /Document: Quote 747\.pdf/);
    assert.equal(sent[0].replyTo, "info@seniorbydesign.com");
  });

  await t.test("an operator allowed to approve hears about quotes too", async () => {
    await act(staff, "operator-authority", { value: true, note: "Owner agreed" });
    assert.deepEqual(taken(), []);
    await act(boss, "request-changes", { quote: "747", note: "Different fabric" });
    assert.deepEqual(taken().map((m) => m.to), ["team@sbd.test,two@sbd.test"]);
    await act(staff, "reopen", { quote: "747", note: "Ready again" });
    assert.deepEqual(taken().map((m) => m.to), ["boss@owner.test", "op@operator.test"]);
  });

  await t.test("an approval tells the team and leaves approvers a receipt", async () => {
    await act(boss, "approve", { quote: "747", revision: (await project()).scopes[0].revision });
    const sent = taken();
    assert.deepEqual(sent.map((m) => m.to), ["boss@owner.test", "op@operator.test", "team@sbd.test,two@sbd.test"]);
    assert.match(sent[0].text, /Document: Quote 747\.pdf/);
    assert.match(sent[2].subject, /^Quote 747 approved/);
  });

  await t.test("an answer goes back to whoever asked", async () => {
    await act(boss, "request-install", { value: "2027-03-04", note: "After Easter if possible" });
    assert.match(taken()[0].text, /Requested date: March 4, 2027/);
    const report = await c.events.findOne({ action: "request-install" });
    await act(staff, "resolve-report", { requestId: report._id, resolution: "accepted", note: "Booked" });
    const sent = taken();
    assert.deepEqual(sent.map((m) => m.to), ["boss@owner.test"]);
    assert.match(sent[0].text, /accepted your installation date request/);
    assert.match(sent[0].text, /SBD's response: Booked/);
  });

  await t.test("payment, order and installation changes reach every client on the project, but not the team", async () => {
    await act(staff, "status", { field: "install", value: "2027-03-04", note: "Confirmed" });
    const sent = taken();
    assert.deepEqual(sent.map((m) => m.to), ["boss@owner.test", "op@operator.test", "viewer@owner.test"]);
    assert.match(sent[0].text, /Installation date: March 4, 2027/);
    await act(staff, "status", { field: "payment", value: "Paid", note: "Received" });
    assert.match(taken()[0].text, /Payment: Paid/);
    await act(staff, "status", { field: "payment", value: "Overdue", note: "Chasing by phone" });
    assert.deepEqual(taken(), []);
  });

  await t.test("projects recorded before payment and dates were followed don't announce old values", async () => {
    await c.projects.updateOne({ _id: "p1" }, { $unset: { "clientNotified.payment": "", "clientNotified.order": "", "clientNotified.install": "" } });
    session = { user: { id: staff, sessionVersion: 0 } };
    await send(manageRoute.POST, { action: "quick-update", id: "p1", version: (await project()).version, field: "stage", value: "Ordering" });
    const sent = taken();
    assert.match(sent[0].text, /Status: Ordering/);
    assert.doesNotMatch(sent[0].text, /Payment|Installation/);
  });

  await t.test("a failed email doesn't fail the action, and is retried once Brevo is back", async () => {
    brevoDown = true;
    await act(boss, "report-payment", { note: "Wire sent" });
    assert.deepEqual(taken(), []);
    brevoDown = false;
    assert.equal((await cron("wrong")).status, 401);
    assert.deepEqual(await (await cron()).json(), { sent: 0, failed: 0 }, "it waits before retrying");
    await queue.updateMany({ state: "failed" }, { $set: { nextAt: new Date(0) } });
    const runs = await Promise.all([cron(), cron()]);
    assert.equal((await Promise.all(runs.map((r) => r.json()))).reduce((n, r) => n + r.sent, 0), 1);
    assert.match(taken()[0].subject, /^Payment reported/);
    assert.equal((await queue.findOne({ eventId: "old" })).state, "pending", "old records are never sent");
  });

  await t.test("new files and photos arrive as one email once things settle", async () => {
    const at = new Date().toISOString(), later = new Date(Date.now() + 45 * 60000);
    const doc = (id, name, extra = {}) => ({ id, name, url: `https://seniorbydesign.sharepoint.com/${id}`, category: "Presentations", historical: false, ingestedAt: at, ...extra });
    const photo = (id) => ({ id, storageId: id, thumbId: id, width: 1, height: 1, name: id, source: "upload", addedAt: at });
    await c.projects.updateOne({ _id: "p1" }, {
      $push: { documents: { $each: [doc("d1", "Lobby concept.pdf"), doc("d2", "Secret.pdf", { hidden: true }), doc("d3", "Quote 9.pdf", { category: "Quotes" })] } },
      $set: { spaces: [{ id: "s1", name: "Courtyard", before: photo("a"), after: photo("b"), version: 1, updatedAt: at }, { id: "s2", name: "Hallway", before: photo("c"), version: 1, updatedAt: at }] },
    });
    await announceSharedItems();
    await cron();
    assert.deepEqual(taken(), [], "still inside the quiet half hour");
    await Promise.all([announceSharedItems(Infinity, later), announceSharedItems(Infinity, later)]);
    await cron();
    const sent = taken();
    assert.deepEqual(sent.map((m) => m.to), ["boss@owner.test", "op@operator.test", "viewer@owner.test"]);
    assert.match(sent[0].text, /Lobby concept\.pdf/);
    assert.match(sent[0].text, /photos: Courtyard/);
    assert.doesNotMatch(sent[0].text, /Secret|Quote 9|Hallway/);
    await announceSharedItems(Infinity, later);
    await cron();
    assert.deepEqual(taken(), []);
  });

  await t.test("the off switch stops client emails and leaves team emails on", async () => {
    process.env.PORTAL_CLIENT_EMAILS = "off";
    await act(boss, "report-delivery", { note: "Sofas arrived" });
    await act(staff, "status", { field: "order", value: "Ordered", note: "Placed" });
    assert.deepEqual(taken().map((m) => m.to), ["team@sbd.test,two@sbd.test"]);
    delete process.env.PORTAL_CLIENT_EMAILS;
  });

  await t.test("with no staff on the portal, the site's own inbox is used", async () => {
    await users.updateMany({ role: { $in: ["admin", "team"] } }, { $set: { portalAccess: false } });
    delete process.env.BREVO_ADMIN_EMAIL;
    assert.deepEqual(await teamRecipients(), ["info@seniorbydesign.com"]);
  });
});
