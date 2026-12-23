// The whole QuickBooks sync against a stand-in for Intuit and a real local database. Nothing here contacts Intuit or sends email.
// Run with: node --test tests/portal.quickbooks.local.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { ObjectId } = require("mongodb");
const { MongoMemoryReplSet } = require(path.join(os.tmpdir(), "sbd-portal-test-tools", "node_modules", "mongodb-memory-server"));
const root = path.resolve(__dirname, "..");
let session = null;
require.extensions[".ts"] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => id === "next-auth" ? { getServerSession: async () => session } : nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};
const REALM = "4620816365";
const customers = [
  { Id: "1", DisplayName: "ReNew REIT", FullyQualifiedName: "ReNew REIT" },
  { Id: "2", DisplayName: "The Phoenix", FullyQualifiedName: "ReNew REIT:The Phoenix", ParentRef: { value: "1" } },
  { Id: "3", DisplayName: "Someone Else", FullyQualifiedName: "Someone Else" },
];
const invoices = [
  { Id: "10", DocNumber: "1010", TxnDate: "2026-10-27", DueDate: "2099-01-01", TotalAmt: 500, Balance: 500, EmailStatus: "EmailSent", CustomerRef: { value: "2", name: "The Phoenix" }, Line: [{ Amount: 500, Description: "50% deposit" }] },
  { Id: "11", DocNumber: "1011", TxnDate: "2026-10-27", DueDate: "2099-01-01", TotalAmt: 900, Balance: 900, EmailStatus: "NotSet", CustomerRef: { value: "1", name: "ReNew REIT" } },
  { Id: "12", DocNumber: "1012", TxnDate: "2026-10-27", TotalAmt: 50, Balance: 0, CustomerRef: { value: "3", name: "Someone Else" } },
];
const intuit = { queries: [], tokens: [], down: false, reject: false, refresh: 0 }, emails = [];
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  const target = new URL(String(url));
  const respond = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
  if (target.host === "api.brevo.com") { emails.push(JSON.parse(init.body)); return respond({ messageId: "x" }, 201); }
  if (target.host === "oauth.platform.intuit.com") {
    const sent = Object.fromEntries(new URLSearchParams(init.body));
    intuit.tokens.push(sent);
    if (intuit.reject) return respond({ error: "invalid_grant" }, 400);
    return respond({ access_token: "access", refresh_token: `refresh-${++intuit.refresh}`, expires_in: 3600 });
  }
  if (target.host === "developer.api.intuit.com") return respond({});
  if (target.host === "quickbooks.api.intuit.com") {
    assert.equal(init.method || "GET", "GET");
    assert.ok(target.pathname.startsWith(`/v3/company/${REALM}/query`));
    if (intuit.down) return respond({ Fault: { Error: [{ Message: "System failure" }] } }, 500);
    const query = target.searchParams.get("query"); intuit.queries.push(query);
    const start = Number(/startposition (\d+)/.exec(query)[1]) - 1;
    const [entity, rows] = query.includes("from Invoice") ? ["Invoice", invoices] : ["Customer", customers];
    const page = rows.slice(start, start + 1000);
    return respond({ QueryResponse: page.length ? { [entity]: page } : {} });
  }
  return realFetch(url, init);
};

test("QuickBooks from connecting to paid", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, {
    MONGODB_URI: mongo.getUri(), QUICKBOOKS_CLIENT_ID: "id", QUICKBOOKS_CLIENT_SECRET: "secret", CRON_SECRET: "cron-test", BREVO_API_KEY: "test",
    SBD_ADMIN_ORIGIN: "https://seniorbydesign.com", SBD_PORTAL_ORIGIN: "https://clients.seniorbydesign.com",
  });
  delete process.env.PORTAL_CLIENT_EMAILS;
  const { collections } = require("../lib/portal/db.ts"), { getUsersCollection } = require("../lib/db.ts");
  const route = require("../app/api/portal/quickbooks/route.ts"), connectRoute = require("../app/api/portal/quickbooks/connect/route.ts");
  const callback = require("../app/api/portal/quickbooks/callback/route.ts"), cronRoute = require("../app/api/portal/quickbooks/sync/route.ts");
  const projectsRoute = require("../app/api/portal/projects/route.ts");
  const clientPromise = require("../lib/mongodb.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });
  const c = await collections(), users = await getUsersCollection();
  const add = async (email, extra) => { const _id = new ObjectId(); await users.insertOne({ _id, email, sessionVersion: 0, emailVerifiedAt: new Date(), ...extra }); return _id.toString(); };
  const admin = await add("admin@sbd.test", { role: "admin", adminGranted: true, portalAccess: true }), team = await add("team@sbd.test", { role: "team", portalAccess: true });
  const client = await add("boss@owner.test", { role: "external" });
  await c.organizations.insertMany([{ _id: "org1", name: "ReNew REIT", type: "company", active: true }, { _id: "org2", name: "Operator Co", type: "operator", active: true }]);
  await c.memberships.insertOne({ _id: "m", userId: client, email: "boss@owner.test", organizationId: "org1", role: "admin", active: true });
  const make = (_id, name) => ({ _id, sourceId: _id, companyId: "org1", operatorId: "org2", name, location: "", address: "", summary: "", scopes: [], documents: [], payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date(), smartsheet: { rowId: 1, snapshot: { payment: null }, syncedAt: new Date() } });
  await c.projects.insertMany([make("phoenix", "GA - The Phoenix"), make("harbor", "FL - Harbor Point")]);
  const as = (id) => { session = id && { user: { id, sessionVersion: 0 } }; };
  const post = async (handler, data = {}) => {
    const response = await handler(new Request("https://seniorbydesign.com/api/portal/quickbooks", { method: "POST", headers: { origin: "https://seniorbydesign.com", "content-type": "application/json" }, body: JSON.stringify(data) }));
    return { status: response.status, value: await response.json() };
  };
  const cron = async () => (await cronRoute.GET(new Request("https://seniorbydesign.com/api/portal/quickbooks/sync", { headers: { authorization: "Bearer cron-test" } })));
  const payment = async (id) => (await c.projects.findOne({ _id: id })).paymentDetail || (await c.projects.findOne({ _id: id })).payment;
  const id = (number) => `${REALM}:${number}`;
  const taken = () => emails.splice(0).map((email) => ({ to: email.to.map((x) => x.email).join(), text: email.textContent }));

  await t.test("only an administrator can connect, and only by finishing a sign-in they started", async () => {
    assert.deepEqual(await (await cron()).json(), { skipped: "QuickBooks is not connected" });
    as(team); assert.equal((await post(connectRoute.POST)).status, 403);
    as(client); assert.equal((await post(connectRoute.POST)).status, 403);
    assert.equal((await route.GET()).status, 403);
    as(admin);
    const begun = await post(connectRoute.POST);
    assert.equal(begun.status, 200, JSON.stringify(begun.value));
    const url = new URL(begun.value.url);
    assert.equal(url.host, "appcenter.intuit.com");
    assert.equal(url.searchParams.get("redirect_uri"), "https://seniorbydesign.com/api/portal/quickbooks/callback");
    const finish = async (state) => (await callback.GET(new Request(`https://seniorbydesign.com/api/portal/quickbooks/callback?code=abc&realmId=${REALM}&state=${state}`))).headers.get("location");
    assert.match(await finish("forged"), /problem=expired/);
    assert.equal(await finish(url.searchParams.get("state")), "https://seniorbydesign.com/portal/quickbooks?connected=1");
    assert.match(await finish(url.searchParams.get("state")), /problem=expired/);
    const saved = JSON.stringify(await c.db.collection("portalQuickBooks").find({}).toArray());
    assert.ok(!saved.includes("refresh-1") && !saved.includes('"access"'));
  });

  await t.test("the first check loads existing invoices and emails nobody", async () => {
    as(null);
    assert.equal((await cronRoute.GET(new Request("https://seniorbydesign.com/x"))).status, 401);
    assert.equal((await cron()).status, 200);
    assert.equal(await payment("phoenix"), "Deposit requested");
    assert.equal(await payment("harbor"), "Awaiting Confirmation");
    assert.deepEqual(taken(), []);
    as(team);
    const status = await (await route.GET()).json();
    assert.deepEqual([status.review.map((x) => x.number), status.other.map((x) => x.number), status.matched.map((x) => x.number)], [["1011"], ["1012"], ["1010"]]);
  });

  await t.test("a check with no news changes nothing", async () => {
    const before = await c.projects.findOne({ _id: "phoenix" });
    await cron();
    assert.deepEqual(await c.projects.findOne({ _id: "phoenix" }), before);
  });

  await t.test("a paid deposit reaches the client once", async () => {
    invoices[0].Balance = 0;
    await cron(); await cron();
    assert.equal(await payment("phoenix"), "Deposit received");
    const sent = taken();
    assert.deepEqual(sent.map((x) => x.to), ["boss@owner.test"]);
    assert.match(sent[0].text, /Payment: Deposit received/);
  });

  await t.test("staff match an unclear invoice and mark it as sent", async () => {
    as(client); assert.equal((await post(route.POST, { action: "match", invoiceId: id(11), projectId: "harbor" })).status, 403);
    as(team);
    assert.equal((await post(route.POST, { action: "match", invoiceId: id(11), projectId: "nope" })).status, 400);
    const matched = await post(route.POST, { action: "match", invoiceId: id(11), projectId: "harbor", always: false });
    assert.deepEqual(matched.value.unsent.map((x) => x.number), ["1011"]);
    assert.equal(await payment("harbor"), "Awaiting Confirmation");
    assert.deepEqual(taken(), []);
    await post(route.POST, { action: "mark-sent", invoiceId: id(11) });
    assert.equal(await payment("harbor"), "Deposit requested");
    assert.equal(taken().length, 1);
    await cron();
    assert.equal(await payment("harbor"), "Deposit requested");
  });

  await t.test("late invoices show as Overdue without an email", async () => {
    invoices[1].DueDate = "2026-01-01";
    await cron();
    assert.equal(await payment("harbor"), "Overdue");
    assert.deepEqual(taken(), []);
  });

  await t.test("a status set by hand stands until an invoice changes", async () => {
    await c.projects.updateOne({ _id: "harbor" }, { $set: { paymentDetail: "Partially paid" }, $inc: { version: 1 } });
    await cron();
    assert.equal(await payment("harbor"), "Partially paid");
    invoices[1].Balance = 0;
    await cron();
    assert.equal(await payment("harbor"), "Paid");
    taken();
  });

  await t.test("taking the invoice off a project puts its earlier status back quietly", async () => {
    as(team);
    await post(route.POST, { action: "unmatch", invoiceId: id(11) });
    assert.equal(await payment("harbor"), "Awaiting Confirmation");
    const harbor = await c.projects.findOne({ _id: "harbor" });
    assert.equal(harbor.quickbooks, undefined);
    assert.ok(!("payment" in harbor.smartsheet.snapshot));
    assert.deepEqual(taken(), []);
    await cron();
    assert.equal(await payment("harbor"), "Awaiting Confirmation");
  });

  await t.test("'every invoice to this customer' covers new ones, which are announced", async () => {
    await post(route.POST, { action: "match", invoiceId: id(12), projectId: "harbor", always: true });
    assert.equal(await payment("harbor"), "Paid");
    assert.deepEqual(taken(), []);
    invoices.push({ Id: "13", DocNumber: "1013", TxnDate: "2026-12-20", TotalAmt: 70, Balance: 70, EmailStatus: "EmailSent", CustomerRef: { value: "3" } });
    await cron();
    assert.equal(await payment("harbor"), "Partially paid");
    assert.equal(taken().length, 1);
  });

  await t.test("clients see the payment status but no invoices", async () => {
    as(client);
    const seen = JSON.stringify(await (await projectsRoute.GET()).json());
    assert.match(seen, /Partially paid/);
    assert.doesNotMatch(seen, /1010|1013|quickbooks|invoices/);
    as(team);
    assert.match(JSON.stringify(await (await projectsRoute.GET()).json()), /1013/);
  });

  await t.test("an outage, an empty answer or an expired sign-in changes nothing", async () => {
    const before = await c.db.collection("portalQuickBooksInvoices").countDocuments();
    intuit.down = true; assert.equal((await cron()).status, 500); intuit.down = false;
    const kept = invoices.splice(0); assert.equal((await cron()).status, 500); invoices.push(...kept);
    assert.equal(await c.db.collection("portalQuickBooksInvoices").countDocuments(), before);
    assert.equal(await payment("phoenix"), "Deposit received");
    await c.db.collection("portalQuickBooks").updateOne({}, { $set: { accessExpiresAt: new Date(0) } });
    intuit.reject = true; assert.equal((await cron()).status, 500); intuit.reject = false;
    assert.equal((await (await route.GET()).json()).expired, true);
    assert.equal((await cron()).status, 200);
    assert.equal(intuit.tokens.at(-1).refresh_token, "refresh-1");
    assert.equal((await (await route.GET()).json()).expired, false);
  });

  await t.test("more than one page of invoices is read", async () => {
    for (let n = 0; n < 1000; n++) invoices.push({ Id: String(5000 + n), TxnDate: "2026-12-20", TotalAmt: 1, Balance: 1, CustomerRef: { value: "1" } });
    assert.equal((await (await cron()).json()).invoices, invoices.length);
    invoices.splice(4);
  });

  await t.test("a deposit and then the full amount on one invoice are told apart", async () => {
    await c.projects.insertOne(make("cedar", "TX - Cedar Grove"));
    const invoice = { Id: "14", DocNumber: "1014", TxnDate: "2026-12-21", TotalAmt: 1000, Balance: 1000, EmailStatus: "EmailSent", CustomerRef: { value: "1" } };
    invoices.push(invoice);
    await cron(); as(team);
    await post(route.POST, { action: "match", invoiceId: id(14), projectId: "cedar" });
    assert.equal(await payment("cedar"), "Deposit requested");
    taken();
    const pays = async (balance, count, expected) => {
      Object.assign(invoice, { Balance: balance, LinkedTxn: Array.from({ length: count }, (_, n) => ({ TxnId: String(n), TxnType: "Payment" })) });
      await cron();
      assert.equal(await payment("cedar"), expected);
      assert.match(taken().map((x) => x.text).join(), new RegExp(`Payment: ${expected}`));
    };
    await pays(500, 1, "Deposit received");
    await pays(200, 2, "Partially paid");
    delete invoice.LinkedTxn; await cron();
    assert.equal(await payment("cedar"), "Partially paid");
    await pays(0, 3, "Paid");
  });

  await t.test("staff correct what an invoice is for, and the sync keeps it", async () => {
    as(client); assert.equal((await post(route.POST, { action: "asks-for", invoiceId: id(14), deposit: true })).status, 403);
    as(team); assert.equal((await post(route.POST, { action: "asks-for", invoiceId: id(14) })).status, 400);
    assert.equal((await post(route.POST, { action: "asks-for", invoiceId: id(14), deposit: true })).status, 200);
    assert.equal(await payment("cedar"), "Deposit received");
    await cron();
    assert.equal(await payment("cedar"), "Deposit received");
    await post(route.POST, { action: "asks-for", invoiceId: id(14), deposit: false });
    assert.equal(await payment("cedar"), "Paid");
    taken();
  });

  await t.test("two checks at once do not overlap", async () => {
    const statuses = (await Promise.all([cron(), cron()])).map((response) => response.status).sort();
    assert.deepEqual(statuses, [200, 500]);
  });

  await t.test("disconnecting removes the sign-in and keeps statuses", async () => {
    as(team); assert.equal((await post(route.POST, { action: "disconnect" })).status, 403);
    as(admin); await post(route.POST, { action: "disconnect" });
    assert.equal(await c.db.collection("portalQuickBooks").countDocuments(), 0);
    assert.equal(await payment("phoenix"), "Deposit received");
  });
});
