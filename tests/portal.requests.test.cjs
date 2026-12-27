const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const Module = require("node:module");
const { randomUUID } = require("node:crypto");
const ts = require("typescript");
const { MongoClient } = require("mongodb");
let MongoMemoryReplSet;
try { ({ MongoMemoryReplSet } = require("mongodb-memory-server")); }
catch { ({ MongoMemoryReplSet } = require(path.join(process.env.SBD_TEST_MODULES || path.join(os.tmpdir(), "sbd-portal-test-tools", "node_modules"), "mongodb-memory-server"))); }
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
const policy = require("../lib/portal/policy.ts");
const requestHelpers = require("../lib/portal/requests.ts");

test("a new request cannot inherit an earlier quote approval", () => {
  const project = { scopes: [{ quote: "old", approval: "Approved", revision: 1, documentId: "doc1", revisionConfirmed: true }], documents: [{ id: "doc1", category: "Quotes", historical: false }], request: { stage: "New Request", quoteReferences: [] } };
  assert.equal(requestHelpers.requestStage(project), "New Request");
  project.request.quoteReferences = ["old"];
  assert.equal(requestHelpers.requestStage(project), "Approved");
  project.scopes[0].approval = "Needs Approval";
  project.documents[0].historical = true;
  assert.equal(requestHelpers.quoteReady(project, project.scopes[0]), false);
  assert.notEqual(requestHelpers.requestStage(project), "Awaiting Approval");
});

test("SBD's explicit workflow phase stays separate from approvals and ordering", () => {
  const project = { scopes: [{ quote: "747", approval: "Approved", revision: 2 }], documents: [], request: { stage: "Presentation" }, payment: "Paid", order: "Delivered", install: "2026-12-01" };
  assert.equal(requestHelpers.projectPhase(project), "Presentation");
  const steps = requestHelpers.projectWorkflow(project);
  assert.equal(steps.length, 7);
  assert.equal(steps.find(step => step.state === "current").label, "Presentation");
  assert.equal(steps.find(step => step.label === "Delivery & install").state, "pending");
  delete project.request;
  assert.equal(requestHelpers.projectPhase(project), "Not recorded");
  assert.ok(requestHelpers.projectWorkflow(project).every(step => step.state === "pending"));
});

test("detailed SBD statuses preserve the existing database semantics", () => {
  const { operationalFields } = require("../lib/portal/project-fields.ts");
  const project = { scopes: [], documents: [], payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null };
  operationalFields({ paymentDetail: "Deposit received", orderDetail: "Partially received" }, project, true);
  assert.equal(project.paymentDetail, "Deposit received");
  assert.notEqual(project.payment, "Paid");
  assert.equal(project.orderDetail, "Partially received");
  assert.equal(project.order, "Ordered");
  operationalFields({ orderDetail: "Received" }, project, true);
  assert.equal(project.order, "Delivered");
  assert.throws(() => operationalFields({ paymentDetail: "Made up" }, project, true));
});

// Exercise the real route handlers and Mongo transactions with an injected
// authenticated actor. The private-preview access gate is never changed.
test("Requests & Quotes: SBD/client workflow, revision safety, isolation and private amounts", async () => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const client = await new MongoClient(mongo.getUri()).connect();
  try {
    const db = client.db("requests-workflow-test");
    const collections = { db, projects: db.collection("projects"), events: db.collection("events"), organizations: db.collection("organizations"), memberships: db.collection("memberships") };
    const staff = { id: "sbd", email: "team@example.test", role: "team", memberships: [] };
    const customer = { id: "client", email: "client@example.test", memberships: [{ organizationId: "company:a", role: "admin", active: true }] };
    const operator = { id: "operator", email: "operator@example.test", memberships: [{ organizationId: "operator:a", role: "admin", active: true }] };
    const member = { ...customer, memberships: [{ organizationId: "company:a", role: "member", active: true }] };
    const outsider = { id: "outsider", email: "other@example.test", memberships: [] };
    let actor = staff;
    const server = {
      requirePortalActor: async (staffRequired = false) => { if (staffRequired && !["admin", "team"].includes(actor.role)) throw new policy.PortalError("SBD staff required", 403); return actor; },
      body: async request => request.json(),
      json: data => Response.json(data),
      failure: error => Response.json({ error: error.message }, { status: error.status || 500 }),
    };
    const database = { collections: async () => collections, transaction: async callback => {
      const session = client.startSession();
      try { return await session.withTransaction(() => callback(session)); } finally { await session.endSession(); }
    } };
    // Who is emailed what is covered in portal.notifications.local.cjs; here, only that a client action queues something.
    const notifications = {
      clientEmailsOn: () => true, projectClients: async () => [], projectName: async project => project.name, teamRecipients: async () => [], deliverSafely: async () => {},
      workflowEmails: ({ event, staff }) => staff ? [] : [{ action: event.action }],
      queueEmails: async (items, session) => { if (items.length) await db.collection("portalNotifications").insertMany(items, { session }); return []; },
    };
    const loadRoute = file => {
      const filename = path.resolve(__dirname, "..", file);
      const routeModule = new Module(filename);
      const nativeRequire = Module.createRequire(filename);
      routeModule.require = id => ({ "@/lib/sharepoint/boundary": require("../lib/sharepoint/boundary.ts"), "@/lib/sharepoint/auto": { checkedProjectFolder: async (_, url) => require("../lib/sharepoint/files.ts").sourcePath(url) }, "@/lib/sharepoint/files": require("../lib/sharepoint/files.ts"), "@/lib/portal/client-updates": { announceProject: async () => {} }, "@/lib/portal/notifications": notifications, "@/lib/portal/db": database, "@/lib/portal/server": server, "@/lib/portal/policy": policy, "@/lib/portal/requests": requestHelpers, "@/lib/portal/names": require("../lib/portal/names.ts"), "@/lib/portal/quotes": require("../lib/portal/quotes.ts"), "@/lib/portal/project-fields": require("../lib/portal/project-fields.ts"), "@/lib/portal/visibility": require("../lib/portal/visibility.ts"), "@/lib/portal/spaces": require("../lib/portal/spaces.ts"), "@/lib/smartsheet/sources": require("../lib/smartsheet/sources.ts"), "@/lib/quickbooks/sync": { projectInvoices: async () => new Map() }, "@/lib/smartsheet/sync": { pushProjectSafely: async () => {} } }[id] || nativeRequire(id));
      routeModule._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
      return routeModule.exports;
    };
    const workflow = loadRoute("app/api/portal/workflow/route.ts");
    const projects = loadRoute("app/api/portal/projects/route.ts");
    const manageProject = loadRoute("app/api/portal/manage-project/route.ts");
    const projectId = "project-a";
    await collections.projects.insertOne({ _id: projectId, sourceId: projectId, companyId: "company:a", operatorId: "operator:a", name: "Test community", location: "Dallas, GA", address: "Test", summary: "Existing community", scopes: [{ code: "MC", label: "Memory Care", quote: "747", approval: "Needs Approval", revision: 1 }], documents: [{ id: "doc1", name: "Quote 747 Rev 1.pdf", category: "Quotes", historical: false, url: "https://seniorbydesign.sharepoint.com/quote747-rev1.pdf" }], payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null, version: 1, archived: false, operatorApproval: false, workflowTouched: false, updatedAt: new Date() });
    await collections.events.insertOne({ _id: "initial", projectId, action: "import", at: new Date(), note: "Test fixture" });
    const current = () => collections.projects.findOne({ _id: projectId });
    const action = async (as, name, data = {}, version) => {
      actor = as;
      const response = await workflow.POST(new Request("http://localhost/api/portal/workflow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ projectId, version: version ?? (await current()).version, eventId: randomUUID(), action: name, ...data }) }));
      return { status: response.status, value: await response.json() };
    };
    const ok = result => assert.equal(result.status, 200, JSON.stringify(result.value));
    assert.equal((await action(outsider, "submit-request", { summary: "No access", type: "Remodel" })).status, 404);
    assert.equal((await action(member, "submit-request", { summary: "No authority", type: "Remodel" })).status, 403);
    ok(await action(customer, "submit-request", { summary: "Refresh the memory care lounge", type: "Remodel", stage: "Quote Sent", quotedAmount: 1, assignedTo: "Injected owner" }));
    let project = await current();
    assert.equal(project.request.stage, "New Request");
    assert.equal(project.request.assignedTo, "");
    assert.equal(project.request.quotedAmount, undefined);
    assert.equal((await action(customer, "submit-request", { summary: "Duplicate", type: "Remodel" })).status, 409);
    assert.equal((await action(customer, "update-request", {})).status, 403);
    const metadata = { summary: "Lounge furniture", type: "Remodel", receivedAt: "2026-10-27", stage: "Quote in Progress", assignedTo: "Design team", presentation: "Draft", quotedAmount: 42000, note: "Scope confirmed" };
    ok(await action(staff, "update-request", metadata));
    actor = customer;
    let view = await (await projects.GET()).json();
    assert.equal(view.projects[0].request.quotedAmount, undefined);
    assert.equal(view.projects[0].request.summary, "Lounge furniture");
    actor = staff;
    view = await (await projects.GET()).json();
    assert.equal(view.projects[0].request.quotedAmount, 42000);
    assert.equal((await action(customer, "approve", { quote: "747", revision: 1 })).status, 409);
    assert.equal((await action(customer, "send-quote", { quote: "747", code: "MC", documentId: "doc1" })).status, 403);
    assert.equal((await action(staff, "send-quote", { quote: "747", code: "ZZ", documentId: "doc1" })).status, 400);
    ok(await action(staff, "send-quote", { quote: "747", code: "MC", documentId: "doc1" }));
    assert.equal((await action(staff, "send-quote", { quote: "747", code: "MC", documentId: "doc1" })).status, 409, "the same file is not sent twice");
    project = await current();
    assert.equal(requestHelpers.requestStage(project), "Awaiting Approval");
    assert.equal((await action(staff, "approve", { quote: "747", revision: project.scopes[0].revision })).status, 400);
    assert.equal((await action(operator, "approve", { quote: "747", revision: project.scopes[0].revision })).status, 403);
    assert.equal((await action(member, "approve", { quote: "747", revision: project.scopes[0].revision })).status, 403);
    ok(await action(customer, "approve", { quote: "747", revision: project.scopes[0].revision }));
    assert.equal(requestHelpers.requestStage(await current()), "Approved");
    ok(await action(customer, "request-changes", { quote: "747", note: "Please revise seating fabric" }));
    project = await current();
    assert.equal(project.scopes[0].approval, "Needs Approval");
    assert.equal(requestHelpers.requestStage(project), "Changes Requested");
    assert.equal((await action(customer, "approve", { quote: "747", revision: project.scopes[0].revision })).status, 409);
    assert.equal((await action(customer, "reopen", { quote: "747", note: "Attempt" })).status, 403);
    const change = await collections.events.findOne({ action: "request-changes" });
    ok(await action(staff, "resolve-report", { requestId: change._id, resolution: "accepted", note: "Preparing revised fabric quote" }));
    assert.equal((await action(customer, "approve", { quote: "747", revision: project.scopes[0].revision })).status, 409);
    const fresh = (id, name) => collections.projects.updateOne({ _id: projectId }, { $push: { documents: { id, name, category: "Quotes", historical: false, hidden: true, url: `https://seniorbydesign.sharepoint.com/${id}.pdf` } } });
    await fresh("doc2", "Quote 747 Rev 2.pdf"); await fresh("doc3", "Quote 748.pdf");
    const sees = async () => { actor = customer; return (await (await projects.GET()).json()).projects[0].documents.map(d => d.id); };
    assert.deepEqual(await sees(), ["doc1"], "clients don't see files that haven't been sent");
    assert.equal((await action(customer, "remove-quote-file", { documentId: "doc2" })).status, 403);
    ok(await action(staff, "remove-quote-file", { documentId: "doc2" }));
    assert.equal((await current()).documents.find(d => d.id === "doc2").removed, true);
    assert.equal((await current()).documents.find(d => d.id === "doc2").skipped, true);
    ok(await action(staff, "restore-quote-file", { documentId: "doc2" }));
    const revision2 = (await current()).documents.find(d => d.id === "doc2");
    assert.equal(revision2.removed, undefined); assert.equal(revision2.skipped, undefined);
    const staleVersion = (await current()).version, before = (await current()).scopes[0].revision;
    ok(await action(staff, "send-quote", { quote: "747", code: "MC", documentId: "doc2", note: "Fabric change addressed" }));
    assert.equal((await current()).scopes[0].revision, before + 1);
    assert.equal((await current()).documents.find(d => d.id === "doc1").historical, true, "the replaced file becomes an earlier version");
    assert.deepEqual(await sees(), ["doc1", "doc2"]);
    project = await current();
    assert.equal(project.scopes[0].changesRequested, false);
    assert.equal(requestHelpers.requestStage(project), "Awaiting Approval");
    assert.equal((await action(customer, "approve", { quote: "747", revision: project.scopes[0].revision }, staleVersion)).status, 409);
    assert.equal((await action(customer, "approve", { quote: "747", revision: project.scopes[0].revision - 1 })).status, 409);
    ok(await action(customer, "approve", { quote: "747", revision: project.scopes[0].revision }));
    const approval = await collections.events.findOne({ action: "approve", "document.id": revision2.id });
    assert.equal(approval.document.url, revision2.url);
    ok(await action(staff, "reopen", { quote: "747", note: "Client requested another review" }));
    assert.equal(requestHelpers.requestStage(await current()), "Awaiting Approval");
    assert.equal((await action(staff, "send-quote", { quote: "749", code: "AL", documentId: "doc2" })).status, 409, "a file belongs to one quote");
    ok(await action(staff, "send-quote", { quote: "748", code: "AL", documentId: "doc3" }));
    assert.deepEqual((await current()).scopes.map(s => [s.quote, s.label, s.revision]).at(-1), ["748", "Assisted Living", 1]);
    // A budget is approved on its own, and the same file can then go out as the final quote.
    await fresh("doc5", "Quote 750.pdf");
    assert.equal((await action(staff, "send-quote", { quote: "750", code: "IL", documentId: "doc5", kind: "maybe" })).status, 400);
    ok(await action(staff, "send-quote", { quote: "750", code: "IL", documentId: "doc5", kind: "budget" }));
    assert.equal((await action(staff, "send-quote", { quote: "750", code: "IL", documentId: "doc5", kind: "final" })).status, 409, "not before the budget is approved");
    ok(await action(customer, "approve", { quote: "750", revision: 1 }));
    ok(await action(staff, "send-quote", { quote: "750", code: "IL", documentId: "doc5", kind: "final" }));
    const promoted = await current();
    assert.deepEqual((({ kind, approval, revision }) => [kind, approval, revision])(promoted.scopes.find(s => s.quote === "750")), ["final", "Needs Approval", 2]);
    assert.equal(promoted.documents.find(d => d.id === "doc5").historical, false);
    // Clients see the contract and release, but not the bill of lading.
    await collections.projects.updateOne({ _id: projectId }, { $set: { milestones: { contractSigned: "2026-12-01", bolFinal: "2026-12-02" } } });
    actor = customer;
    assert.deepEqual((await (await projects.GET()).json()).projects[0].milestones, { contractSigned: "2026-12-01" });
    await collections.projects.insertOne({ _id: "elsewhere", companyId: "company:z", operatorId: "operator:z", scopes: [{ quote: "900" }], documents: [] });
    await fresh("doc4", "Quote 900.pdf");
    assert.equal((await action(staff, "send-quote", { quote: "900", code: "ALL", documentId: "doc4" })).status, 409, "a quote number belongs to one project");
    await collections.projects.deleteOne({ _id: "elsewhere" });
    actor = customer;
    const history = await (await workflow.GET(new Request(`http://localhost/api/portal/workflow?project=${projectId}`))).json();
    assert.ok(history.some(e => e.action === "request-changes" && e.note.includes("fabric")));
    assert.ok(history.every(e => !e.document && !e.before && !e.after));
    assert.ok(await db.collection("portalNotifications").countDocuments() > 0);
    await collections.projects.updateOne({ _id: projectId }, { $set: { archived: true } });
    assert.equal((await action(customer, "request-changes", { quote: "747", note: "Archived" })).status, 404);
    // The same atomic endpoint backs the SBD prototype's New/Edit dialog.
    await collections.organizations.insertMany([{ _id: "company:a", name: "Client A", type: "company", active: true }, { _id: "operator:a", name: "Operator A", type: "operator", active: true }]);
    const manage = async (as, data) => {
      actor = as;
      const response = await manageProject.POST(new Request("http://localhost/api/portal/manage-project", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) }));
      return { status: response.status, value: await response.json() };
    };
    const draft = { action: "create", companyId: "company:a", operatorId: "operator:a", name: "New workflow sample", location: "Dallas", address: "Sample address", summary: "Sample project", requestSummary: "Furniture scope", receivedAt: "2026-10-27", type: "Remodel", stage: "Scoping", presentation: "Draft in review", assignedTo: "Design team", quoteReference: "DRAFT-748", quotedAmount: 12000, contactName: "Client contact", contactEmail: "contact@example.test", progressEstimate: 15, notes: "Sample workflow notes", paymentDetail: "Deposit requested", orderDetail: "Awaiting deposit", install: "2026-12-01" };
    assert.equal((await manage(customer, draft)).status, 403);
    const saved = await manage(staff, draft); ok(saved);
    let created = await collections.projects.findOne({ _id: saved.value.id });
    assert.equal(created.request.stage, "Scoping");
    assert.equal(created.request.contactEmail, "contact@example.test");
    assert.equal(created.request.progressEstimate, 15);
    assert.equal(created.request.quoteReference, "DRAFT-748");
    assert.equal(created.payment, "Awaiting Payment");
    assert.equal(created.paymentDetail, "Deposit requested");
    assert.equal(created.order, "Awaiting Confirmation");
    assert.equal(created.orderDetail, "Awaiting deposit");
    assert.equal(created.scopes.length, 0); // A draft reference cannot fabricate approval.
    const edit = { ...draft, action: "update", id: created._id, version: created.version, archived: false, stage: "Quote Sent", presentation: "Presented", progressEstimate: 35 };
    ok(await manage(staff, edit));
    assert.equal((await manage(staff, edit)).status, 409);
    created = await collections.projects.findOne({ _id: created._id });
    assert.equal(created.request.stage, "Quote Sent");
    assert.equal(created.request.progressEstimate, 35);
    assert.equal((await manage(staff, { ...edit, version: created.version, orderDetail: "POs placed" })).status, 400);
    const count = await collections.projects.countDocuments();
    assert.equal((await manage(staff, { ...draft, contactEmail: "invalid-email" })).status, 400);
    assert.equal(await collections.projects.countDocuments(), count);
    actor = customer;
    const customerProjects = await (await projects.GET()).json();
    const visible = customerProjects.projects.find(p => p._id === created._id);
    assert.equal(visible.request.quotedAmount, undefined);
    assert.equal(visible.request.contactName, "Client contact");

    await collections.projects.updateOne({ _id: projectId }, { $set: { archived: false, companyId: "company:a", operatorId: "operator:a", payment: "Awaiting Payment", paymentDetail: "Deposit requested" } });
    // A client's message stays on the staff list, and in the history, until SBD answers it.
    const listed = async as => { actor = as; return (await (await projects.GET()).json()).projects.find(p => p._id === projectId); };
    ok(await action(customer, "delivery-issue", { note: "A chair arrived damaged" }));
    ok(await action(customer, "report-payment", { note: "Payment sent" }));
    await collections.events.insertMany(Array.from({ length: 120 }, (_, n) => ({ _id: `sync-${n}`, projectId, action: "files-imported", at: new Date(Date.now() + 60000 + n), note: "Files added" })));
    assert.deepEqual((await listed(staff)).openReports.sort(), ["delivery-issue", "report-payment"]);
    assert.equal((await listed(customer)).openReports, undefined, "clients don't receive the staff list");
    actor = staff;
    const activity = await (await workflow.GET(new Request(`http://localhost/api/portal/workflow?project=${projectId}`))).json();
    const issue = (activity.events || activity).find(e => e.action === "delivery-issue");
    assert.ok(issue, "an unanswered message is still in the history after a long file sync");
    await collections.projects.updateOne({ _id: projectId }, { $set: { payment: "Paid", paymentDetail: "Paid" } });
    assert.deepEqual((await listed(staff)).openReports, ["delivery-issue"], "recording the payment settles the payment message");
    ok(await action(staff, "resolve-report", { requestId: issue._id, resolution: "accepted", note: "A new chair is on its way" }));
    assert.equal((await listed(staff)).openReports, undefined);
  } finally { await client.close(); await mongo.stop(); }
});

test("staff team assignments are admin-only and independent of access", async () => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  const client = await new MongoClient(mongo.getUri()).connect();
  try {
    const db = client.db("staff-test");
    const users = db.collection("users");
    const original = { email: "glenn@sbdid.com", role: "admin", portalAccess: false, sessionVersion: 3, position: "Existing title" };
    const id = (await users.insertOne({ ...original })).insertedId.toString();
    const external = (await users.insertOne({ role: "external" })).insertedId.toString();
    let actor = { id, role: "team" };
    const filename = path.resolve(__dirname, "../app/api/admin/users/route.ts");
    const route = new Module(filename);
    const deps = {
      "@/lib/portal/server": {
        requireActor: async () => actor, body: request => request.json(),
        json: data => Response.json(data),
        failure: error => Response.json({ error: error.message }, { status: error.status || 500 }),
      },
      "@/lib/db": { getUsersCollection: async () => users },
      "@/lib/portal/db": { collections: async () => ({ db }) },
      "@/lib/portal/accounts": {}, "@/lib/portal/rate-limit": {}, "@/lib/portal/policy": policy,
      "@/lib/staff-teams": require("../lib/staff-teams.ts"),
    };
    route.require = key => deps[key] || Module.createRequire(filename)(key);
    require.extensions[".ts"](route, filename);
    const put = data => route.exports.PUT(new Request("http://localhost/api/admin/users", { method: "PUT", body: JSON.stringify({ id, ...data }) }));
    const assignment = { team: "arch", title: "Design Coordinator", lead: "Sample Lead" };
    assert.equal((await put({ assignment })).status, 403);
    actor = { id, role: "admin" };
    assert.equal((await put({ assignment, role: "team" })).status, 400);
    assert.equal((await put({ assignment: { ...assignment, team: "constructor" } })).status, 400);
    assert.equal((await put({ assignment, id: external })).status, 404);
    assert.equal((await put({ assignment })).status, 200);
    const { users: staff } = await (await route.exports.GET()).json();
    assert.deepEqual(staff[0].assignment, assignment);
    assert.equal((await put({ assignment: { team: "studio", title: "", lead: "" } })).status, 200);
    assert.equal((await users.findOne({ email: original.email })).assignment.team, "studio");
    assert.equal((await put({ assignment: null })).status, 200);
    assert.deepEqual(await users.findOne({ email: original.email }, { projection: { _id: 0, updatedAt: 0 } }), original);
  } finally {
    await client.close();
    await mongo.stop();
  }
});
