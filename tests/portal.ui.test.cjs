const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const root = path.resolve(__dirname, "..");
for (const extension of [".ts", ".tsx"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = id => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
};
const { RequestPipeline, ProjectRequestsQuotes } = require("../components/portal/RequestsQuotes.tsx");
const { ApprovalQueue } = require("../components/portal/PortalDirectories.tsx");
const organizations = [{ _id: "company:a", name: "Client A", type: "company", active: true }, { _id: "operator:a", name: "Operator A", type: "operator", active: true }];
const actor = { id: "client", email: "client@example.test", memberships: [{ organizationId: "company:a", role: "admin", active: true }] };
const project = { _id: "community-a", name: "Community A", companyId: "company:a", operatorId: "operator:a", summary: "Lounge refresh", location: "Dallas", request: { summary: "Lounge refresh", receivedAt: "2026-10-27", type: "Remodel", stage: "Quote Sent", presentation: "Presented", quotedAmount: 42000, quoteReferences: ["747"] }, scopes: [{ quote: "747", label: "Memory Care", approval: "Needs Approval", revision: 2, revisionConfirmed: true, documentId: "doc" }], documents: [{ id: "doc", name: "Quote 747 Revision 2.pdf", historical: false, category: "Quotes" }], payment: "Awaiting Payment", order: "Awaiting Confirmation", install: null, archived: false, version: 1 };
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props));
test("SBD tracker structure matches the example's tables and Details routing", () => {
  const html = render(RequestPipeline, { projects: [project], organizations, staff: true, mode: "requests", onSaved() {} });
  assert.match(html, /<table/);
  assert.match(html, /Organization \/ Project<\/th><th scope="col" class="portal-tracker-state">State<\/th><th scope="col">Current stage<\/th><th scope="col">Quotes<\/th><th scope="col">Order \/ Installation<\/th>/);
  assert.match(html, /\?from=requests/);
  assert.match(html, /#approvals/);
  assert.match(html, /New project/);
  assert.match(html, /<dialog/);
  assert.match(html, /Client contact/);
  assert.match(html, /Progress estimate/);
});
test("staff change stage, order and install in the row; projects show who holds the next move", () => {
  const html = render(RequestPipeline, { projects: [project], organizations, staff: true, mode: "projects", onSaved() {} });
  assert.match(html, /aria-label="Stage for Community A"/);
  assert.match(html, /aria-label="Order status for Community A"/);
  assert.match(html, /aria-label="Estimated installation for Community A"/);
  assert.match(html, /With client/);
  assert.match(html, /Waiting for the client to approve the quote/);
});
test("overview opens with what each audience must do, and never asks a client to review an unready quote", () => {
  const { WorkQueue } = require("../components/portal/ProjectWork.tsx");
  const name = id => id;
  const client = render(WorkQueue, { projects: [project], staff: false, name });
  assert.match(client, /What we need from you/);
  assert.match(client, /Review quote/);
  assert.match(client, /#approvals/);
  const unready = { ...project, scopes: [{ ...project.scopes[0], revisionConfirmed: false }] };
  const notYet = render(WorkQueue, { projects: [unready], staff: false, name });
  assert.match(notYet, /SBD is finalizing your quote/);
  assert.doesNotMatch(notYet, /Review quote/);
  const staff = render(WorkQueue, { projects: [unready], staff: true, name });
  assert.match(staff, /Your team&#x27;s next moves/);
  assert.match(staff, /Send the quote file/);
});
test("quote details show phase and install to clients, and notes and budgets only to staff", () => {
  const { QuoteRows } = require("../components/portal/ProjectWork.tsx");
  const row = { quote: "664", name: "GA - Phoenix - MC", install: "2026-11-18", projectPhase: "8. Procurement" };
  const client = render(QuoteRows, { project: { ...project, sheetQuoteRows: [row] }, staff: false });
  assert.match(client, /Quote 664/);
  assert.match(client, /Procurement/);
  assert.match(client, /Nov 18, 2026/);
  assert.doesNotMatch(client, /Staff only|All Smartsheet details|SBD owner/);
  const staff = render(QuoteRows, { project: { ...project, sheetQuoteRows: [{ ...row, rowId: 1, details: { Status: "Paid", Notes: "internal", "Approved Budget": "$138,317" } }] }, staff: true });
  assert.match(staff, /Staff only/);
  assert.match(staff, /internal/);
  assert.match(staff, /\$138,317/);
  assert.equal(render(QuoteRows, { project, staff: true }), "");
});
test("client tables preserve structure but hide staff creation and private amounts", () => {
  const html = render(RequestPipeline, { projects: [project], organizations, staff: false, mode: "requests", onSaved() {} });
  assert.match(html, /<table/);
  assert.doesNotMatch(html, /<dialog|New project|42,000/);
  const orders = render(RequestPipeline, { projects: [project], organizations, staff: false, mode: "orders", onSaved() {} });
  assert.match(orders, /Current stage<\/th><th scope="col">Quotes<\/th>/);
  assert.match(orders, /Order confirmation pending/);
  assert.match(orders, /Please review and approve your quote/);
  assert.match(orders, /Needs you/);
  assert.doesNotMatch(orders, /aria-label="Stage for/);
});
test("approval queue opens Approvals while client quote decisions remain revision bound", () => {
  const queue = render(ApprovalQueue, { projects: [project], organizations });
  assert.match(queue, /\?from=approvals#approvals/);
  const html = render(ProjectRequestsQuotes, { project, staff: false, actor, busy: false, workflow() {}, events: [] });
  assert.match(html, /Quote 747<\/h3><p>Revision 2/);
  assert.equal((html.match(/<p>Revision 2/g) || []).length, 1, "each quote is listed once");
  assert.match(html, /<button>Approve quote<\/button>/);
  assert.doesNotMatch(html, /Quote files|Upload quote|Send to client/);
  const changed = render(ProjectRequestsQuotes, { project: { ...project, scopes: [{ ...project.scopes[0], changesRequested: true }] }, staff: false, actor, busy: false, workflow() {}, events: [] });
  assert.doesNotMatch(changed, />Approve quote<\/button>/);
});

const OrganizationDirectory = require("../components/portal/OrganizationDirectory.tsx").default;
test("organization directory combines people, scoped admin invitations and mobile search", () => {
  const props = { organizations, members: [{ _id: "m", organizationId: "company:a", email: "jane@example.test", fullName: "Jane Smith", position: "Director", phone: "5551234567", role: "admin", active: true }], projects: [], invitations: [], busy: false, send() {} };
  const staff = render(OrganizationDirectory, { ...props, staff: true, manage: () => true });
  assert.match(staff, /New organization/);
  assert.match(staff, /type="search"/);
  assert.match(staff, /Client A<\/strong><small>0 projects \/ 1 person</);
  assert.match(staff, /Organizations<span>1.*Operators<span>1/);
  const member = render(OrganizationDirectory, { ...props, organizations:[organizations[0]],staff: false });
  assert.match(member,/People &amp; access/); assert.doesNotMatch(member, /Rename|New organization/);
});
test("an organization's projects are grouped by operator, closed when there are many", () => {
  const members = [{ _id: "m", organizationId: "company:a", email: "jane@example.test", role: "member", active: true, projectIds: ["p0"] }];
  const list = count => Array.from({ length: count }, (_, i) => ({ ...project, _id: `p${i}`, name: `Community ${i}`, companyId: "company:a", operatorId: i % 2 ? "operator:b" : "operator:a", archived: false }));
  const props = { organizations: [organizations[0]], members, invitations: [], staff: false, actorId: "", send() {}, reload() {}, name: id => ({ "operator:a": "Operator A", "operator:b": "Operator B" })[id] };
  const few = render(OrganizationDirectory, { ...props, projects: list(4) });
  assert.match(few, /Operator A<\/strong><span>2 projects.*Community 0.*Operator B<\/strong><span>2 projects.*Community 1/s);
  assert.match(few, /1 person can see it<span[^>]*>: Community 0/);
  assert.match(few, /No one can see it<span[^>]*>: Community 1/);
  // A client's operator is named, but its page is not offered to someone who can't manage it.
  assert.doesNotMatch(few, /page →/);
  const many = render(OrganizationDirectory, { ...props, projects: list(40) });
  assert.match(many, /40 projects across 2 operators/);
  assert.doesNotMatch(many, /Community/);
});

test("only SBD staff are offered Add projects and Remove", () => {
  const props = { organizations: [organizations[0]], members: [], invitations: [], projects: [{ ...project, companyId: "company:a", operatorId: "" }], actorId: "", send() {}, reload() {}, name: id => id ? id : "No operator" };
  const { SearchParamsContext } = require("next/dist/shared/lib/hooks-client-context.shared-runtime");
  const page = staff => renderToStaticMarkup(React.createElement(SearchParamsContext.Provider, { value: new URLSearchParams({ account: "company:a" }) }, React.createElement(OrganizationDirectory, { ...props, staff })));
  const staff = page(true), client = page(false);
  assert.match(staff, /\+ Add projects/); assert.match(staff, />Remove</); assert.match(staff, /No operator/);
  assert.match(client, /Community A/); assert.doesNotMatch(client, /Add projects|>Remove</);
});
test("moving a project says who gains and loses it", () => {
  const { accessChange } = require("../lib/portal/project-viewers.ts");
  const member = (email, organizationId, projectIds) => ({ email, organizationId, projectIds, active: true, role: "member" });
  const moved = { _id: "p", companyId: "company:a", operatorId: "operator:a", archived: false };
  const members = [member("both@x.test", "operator:a"), member("both@x.test", "company:a"), member("op@x.test", "operator:a", ["p"]), member("new@x.test", "operator:b"), member("chosen@x.test", "operator:b", ["other"])];
  assert.deepEqual(accessChange(moved, "operator:a", "operator:b", members), { lose: ["op@x.test"], gain: ["new@x.test"] });
  assert.deepEqual(accessChange(moved, "operator:a", "", members), { lose: ["op@x.test"], gain: [] });
  assert.deepEqual(accessChange({ ...moved, operatorId: "" }, "", "operator:b", members), { lose: [], gain: ["new@x.test"] });
});

const { PortalPortfolio } = require("../components/portal/PortalWorkspace.tsx");
test("overview viewing scope filters cards and counts for companies and operators", () => {
  const second = { ...project, _id: "other", name: "Other Community", companyId: "company:b", operatorId: "operator:b" };
  const props = { staff: true, view: "overview", projects: [project, second], organizations, search: "", setSearch() {}, setOrg() {}, name: id => organizations.find(o => o._id === id)?.name || id, open() {}, navigate() {} };
  for (const org of ["company:a", "operator:a"]) {
    const html = render(PortalPortfolio, { ...props, org });
    assert.match(html, /Community A/);
    assert.doesNotMatch(html, /Other Community/);
    assert.match(html, /1 project/);
    assert.match(html, /organization=(company|operator)%3Aa/);
  }
  const all = render(PortalPortfolio, { ...props, org: "" });
  assert.match(all, /Other Community/);
  assert.match(all, /All organizations and operators .*2 projects/);
  const empty = render(PortalPortfolio, { ...props, org: "company:empty" });
  assert.match(empty, /Nothing is waiting on your team/);
  assert.doesNotMatch(all, /View project/, "staff overview leaves project cards to the Projects page");
  assert.match(render(PortalPortfolio, { ...props, staff: false, org: "company:a" }), /View project/);
});

test("quote references remain visible without an entered amount for either audience", () => {
  const imported = { ...project, request: { ...project.request, quotedAmount: undefined } };
  for (const staff of [true, false]) {
    const html = render(RequestPipeline, { projects: [imported], organizations, staff, mode: "projects", onSaved() {} });
    assert.match(html, /Quote 747/);
    const tracker = html.slice(html.indexOf('<table'));
    assert.doesNotMatch(tracker, /Not entered|Not started|Awaiting Confirmation/);
    assert.match(html, /Next step/);
  }
});

test("presentation section leads with current files, keeps history, and hides import controls from clients", () => {
  const ProjectFiles = require("../components/portal/ProjectFiles.tsx").default;
  const sample = { ...project, documents: [
    { id: "pres2", name: "Design presentation.pdf", category: "Presentations", revision: 2, historical: false },
    { id: "pres1", name: "Earlier presentation.pdf", category: "Presentations", revision: 1, historical: true },
    { id: "quote", name: "Quote.pdf", category: "Quotes", historical: false },
  ] };
  const staff = render(ProjectFiles, { project: sample, presentation: true, admin: true, onChanged: async () => {} });
  assert.ok(staff.indexOf("Design presentation.pdf") < staff.indexOf("Add presentation"));
  assert.match(staff, /Version 2/);
  assert.match(staff, /Earlier versions \(1\)/);
  assert.doesNotMatch(staff, /Quote\.pdf|SharePoint file link|name="replacesId"/);
  const client = render(ProjectFiles, { project: sample, presentation: true, admin: false, onChanged: async () => {} });
  assert.match(client, /Earlier presentation.pdf/);
  assert.doesNotMatch(client, /Add presentation|Check for updates|import options/);
  const docs = render(ProjectFiles, { project: sample, presentation: false, admin: false, onChanged: async () => {} });
  assert.match(docs, /Quote.pdf/);
  assert.doesNotMatch(docs, /Design presentation.pdf|Earlier presentation.pdf/);
});


test("project invitations explain scope and support multiple addresses", () => {
  const {AccessDrawer,ProjectPeople}=require("../components/portal/OrganizationDirectory.tsx");
  const props={project,projects:[project,{...project,_id:"other"}],org:organizations[0],organizations:[organizations[0]],members:[],invitations:[]};
  const html=render(AccessDrawer,props);
  assert.equal((html.match(/type="checkbox" checked/g)||[]).length,1);
  assert.match(html,/Send invitations/);
  assert.match(render(ProjectPeople,props),/People with access/);
  assert.equal(render(ProjectPeople,{...props,organizations:[]}).includes("Invite people"),false);
});

test("file source paths appear in staff hints and not client markup", () => {
  const ProjectFiles = require("../components/portal/ProjectFiles.tsx").default;
  const data = { ...project, documents: [{ ...project.documents[0], sourceLocation: "/sites/SBDFiles/Shared Documents/Comm - Remodels/Southland/Quotes/Quote.pdf" }] };
  const staff = render(ProjectFiles, { project: data, presentation: false, admin: false, staff: true, onChanged() {} });
  assert.match(staff, /SharePoint:.*Southland\/Quotes\/Quote.pdf/);
  const client = render(ProjectFiles, { project: data, presentation: false, admin: false, staff: false, onChanged() {} });
  assert.doesNotMatch(client, /SBDFiles/);
});


test("Documents library exposes source hints on current and earlier files for staff only", () => {
  const source = "/sites/SBDFiles/Shared Documents/Comm - Remodels/Southland/Presentations/Presentation.pdf";
  const props = { view: "documents", projects: [{ ...project, documents: [
    { ...project.documents[0], sourceLocation: source },
    { ...project.documents[0], id: "prior", historical: true, sourceLocation: source + ".old" },
    { ...project.documents[0], id: "legacy" },
  ] }], organizations, search: "", org: "", name: id => id, setSearch() {}, setOrg() {}, open() {}, navigate() {} };
  const staff = render(PortalPortfolio, { ...props, staff: true });
  assert.equal((staff.match(/data-source="SharePoint:/g) || []).length, 2);
  assert.match(staff, /No SharePoint source path is recorded/);
  const client = render(PortalPortfolio, { ...props, staff: false });
  assert.doesNotMatch(client, /SBDFiles|No SharePoint source path/);
});


test("organization invites accept multiple addresses and clearly label account-wide access", () => {
  const Form = require("../components/portal/OrganizationDirectory.tsx").AccessDrawer;
  const html = render(Form, { org:organizations[0],projects:[project] });
  assert.match(html, /<textarea/);
  assert.match(html, /All current and future projects/);
  assert.match(html, /Send invitations/);
  assert.match(html, /0 selected projects/);
});
test("batch invitations validate and deduplicate emails and retain per-address failures", async () => {
  const { inviteEmails, sendInviteBatch } = require("../lib/portal/invite-batch.ts");
  assert.deepEqual(inviteEmails("One@example.test, two@example.test; ONE@example.test\nthree@example.test"), ["one@example.test", "two@example.test", "three@example.test"]);
  assert.throws(() => inviteEmails("good@example.test, invalid"), /Check this email/);
  assert.throws(() => inviteEmails(""), /between 1 and 20/);
  assert.throws(() => inviteEmails(Array.from({ length: 21 }, (_, i) => `p${i}@example.test`).join(",")), /between 1 and 20/);
  const sent = [];
  const results = await sendInviteBatch(["one@example.test", "two@example.test"], async email => { if (email.startsWith("one")) throw new Error("Delivery failed"); sent.push(email); });
  assert.deepEqual(results.map(result => result.sent), [false, true]);
  assert.deepEqual(sent, ["two@example.test"]);
});

test("development details stay off the screen", () => {
  const read = file => fs.readFileSync(path.join(root, "components/portal", file), "utf8");
  const files = fs.readdirSync(path.join(root, "components/portal")).filter(file => file.endsWith(".tsx"));
  for (const file of files) assert.doesNotMatch(read(file), /title=\{smartsheetHint/, `${file} shows sync details as a browser tooltip`);
  assert.doesNotMatch(files.map(read).join("\n"), /Pending notifications|SMARTSHEET_ACCESS_TOKEN|Permanent slug|Project ID:/);
  const html = render(RequestPipeline, { projects: [project], organizations, staff: false, mode: "projects", onSaved() {} });
  assert.doesNotMatch(html, /title="(Smartsheet|Portal)/);
});
test("clients don't see sync and import entries in project history", () => {
  const { visibleEvents } = require("../lib/portal/visibility.ts");
  const events = ["approve", "smartsheet-sync", "import", "import-rollback", "files-imported"].map(action => ({ action, note: "" }));
  assert.deepEqual(visibleEvents(events, [], false).map(e => e.action), ["approve", "files-imported"]);
  assert.equal(visibleEvents(events, [], true).length, events.length);
});

test("links from emails and bookmarks open the tab that now holds them", () => {
  const { projectSections, sectionFromHash } = require("../components/portal/sections.ts");
  const opens = { overview: "overview", quotes: "quotes", approvals: "quotes", presentation: "documents", documents: "documents", payment: "orders", orders: "orders", updates: "orders", photos: "photos", contacts: "contacts", team: "contacts", activity: "contacts", "": "overview", unknown: "overview" };
  for (const [hash, section] of Object.entries(opens)) assert.equal(sectionFromHash(hash).section, section, hash);
  assert.deepEqual(sectionFromHash("quote-747"), { section: "quotes", target: "quote-747" });
  assert.equal(projectSections.length, 6);
});
test("portal questions use the portal's own window, not the browser's", () => {
  const dir = path.join(root, "components/portal");
  for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".tsx")))
    assert.doesNotMatch(fs.readFileSync(path.join(dir, file), "utf8"), /[^.\w](window\.)?(confirm|prompt|alert)\(/, file);
});
test("empty values stay blank in the projects list", () => {
  const bare = { ...project, scopes: [], install: null, request: { ...project.request, quoteReference: undefined, quoteReferences: undefined, quotedAmount: undefined } };
  const html = render(RequestPipeline, { projects: [bare], organizations, staff: false, mode: "projects", onSaved() {} });
  assert.doesNotMatch(html, /No quote reference|Not requested|To be scheduled/);
});
test("the document library keeps projects closed until opened or searched", () => {
  const second = { ...project, _id: "b", name: "Community B" };
  const props = { view: "documents", staff: false, projects: [project, second], organizations, org: "", name: id => id, setSearch() {}, setOrg() {}, open() {}, navigate() {} };
  assert.doesNotMatch(render(PortalPortfolio, { ...props, search: "" }), /<details[^>]* open/);
  const found = render(PortalPortfolio, { ...props, search: "Community B" });
  assert.match(found, /<details[^>]* open/); assert.doesNotMatch(found, /Community A/);
});

test("file tools ignore old SharePoint review queues and keep manual import available", () => {
  const FileIngest = require("../components/portal/FileIngest.tsx").default;
  const filesSync = { at: "2026-01-01", pending: [{ name: "Old draft.pdf", category: "", url: "draft" }] };
  for (const presentation of [true, false]) {
    const html = render(FileIngest, { project: { ...project, filesSync }, presentation, onChanged() {} });
    assert.doesNotMatch(html, /Old draft|review|publish file/i);
    assert.match(html, presentation ? /Add presentation/ : /Add file/);
  }
});
test("staff see unsent quote files with send and remove; clients see only their own decision", () => {
  const data = { ...project, documents: [...project.documents,
    { id: "new", name: "Quote 748 AL.pdf", category: "Quotes", historical: false, hidden: true },
    { id: "gone", name: "Quote old.pdf", category: "Quotes", historical: false, hidden: true, removed: true },
    { id: "local", name: "Quote 749.pdf", category: "Quotes", historical: false, hidden: true, sharepointPending: true },
  ] };
  const staff = render(ProjectRequestsQuotes, { project: data, staff: true, actor: null, busy: false, workflow() {}, events: [] });
  assert.match(staff, /Waiting on client/);
  assert.equal((staff.match(/>Send to client</g) || []).length, 2);
  assert.match(staff, /Removed files \(1\)/); assert.match(staff, /Save to SharePoint/); assert.match(staff, /Upload quote/);
  assert.match(staff, /Approved budget/); assert.doesNotMatch(staff, />Approve quote</);
  const client = render(ProjectRequestsQuotes, { project, staff: false, actor, busy: false, workflow() {}, events: [] });
  assert.match(client, /Waiting for your approval/); assert.doesNotMatch(client, /SharePoint|\$42,000/);
});
test("the quote history dates each handoff and never guesses a missing one", () => {
  const { quoteHistory } = require("../lib/portal/quotes.ts");
  const quote = project.scopes[0].quote, data = { ...project, scopes: [{ ...project.scopes[0], approval: "Approved" }], request: { ...project.request, receivedAt: "2026-07-27" } };
  const event = (action, day, extra = {}) => ({ _id: action + day, action, at: `2026-08-${day}T15:00:00.000Z`, email: "a@sbd.test", quote, ...extra });
  const events = [event("approve", "20"), event("send-quote", "14"), event("files-imported", "13"), event("request-changes", "12", { note: "Fewer chairs" }), event("send-quote", "10")];
  const steps = quoteHistory(data, events, true);
  assert.deepEqual(steps.map(step => [step.at?.slice(0, 10), step.with]), [["2026-07-27", "sbd"], ["2026-08-10", "client"], ["2026-08-12", "sbd"], ["2026-08-14", "client"], ["2026-08-20", "sbd"]]);
  assert.match(steps[1].title, /^SBD sent quote/); assert.match(steps[3].title, /a revised quote/); assert.equal(steps[2].note, "Fewer chairs");
  assert.match(quoteHistory(data, events, false).at(-1).title, /^You approved/);
  // Approved here, but the portal never recorded it being sent.
  const undated = quoteHistory(data, [event("approve", "20")], true);
  assert.deepEqual(undated.map(step => step.at?.slice(0, 10)), ["2026-07-27", undefined, "2026-08-20"]);
  const html = render(ProjectRequestsQuotes, { project: data, staff: true, actor: null, busy: false, workflow() {}, events: [event("approve", "20")] });
  assert.match(html, /Quote and Approval history/); assert.match(html, /Date not recorded/); assert.doesNotMatch(html, /Background/);
});
test("a quote file suggests its number and care type", () => {
  const { guessQuote } = require("../lib/portal/quotes.ts");
  const bare = { scopes: [], request: { quoteReference: "738" } };
  assert.deepEqual(guessQuote("Southland proposal.pdf", bare), { quote: "738", code: "ALL" });
  assert.deepEqual(guessQuote("Quote_801_MC REV 2.pdf", bare), { quote: "801", code: "MC" });
  assert.deepEqual(guessQuote("Quote 12-8-26.pdf", { scopes: [] }), { quote: "", code: "ALL" });
  assert.deepEqual(guessQuote("Assisted Living quote #664.pdf", { scopes: [] }), { quote: "664", code: "AL" });
  assert.deepEqual(guessQuote("Quote 747.pdf", project).quote, "747");
});
test("an approved quote stops asking the client to review it", () => {
  const { projectAction } = require("../lib/portal/requests.ts");
  const done = { ...project, scopes: [{ ...project.scopes[0], approval: "Approved" }], request: { ...project.request, stage: "Awaiting Approval" }, payment: "Awaiting Confirmation", paymentDetail: undefined };
  assert.equal(projectAction(done, true).owner, "sbd"); assert.match(projectAction(done, false).label, /Quote approved/);
});
test("projects show a clean name and state, while the sheet's own name stays in the edit form", () => {
  const { ProjectEditor } = require("../components/portal/ProjectEditor.tsx");
  const sheetName = "MI - American House - Livonia - Renew Reit";
  const michigan = { ...project, name: sheetName, title: "American House - Livonia", state: "MI", location: "Livonia, MI" };
  const georgia = { ...project, _id: "community-b", name: "GA - The Phoenix", title: "The Phoenix", state: "GA", location: "" };
  const list = render(RequestPipeline, { projects: [michigan, georgia], organizations, staff: false, mode: "projects", onSaved() {} });
  assert.match(list, />American House - Livonia<\/a>/);
  assert.doesNotMatch(list, /MI - American/);
  assert.match(list, /<option value="GA">Georgia<\/option><option value="MI">Michigan<\/option>/);
  assert.match(list, /<abbr title="Michigan"[^>]*>MI<\/abbr>/);
  // Saving the form must never send the clean name to Smartsheet.
  assert.ok(render(ProjectEditor, { project: michigan, organizations, onSaved() {} }).includes(`name="name" required="" maxLength="200" value="${sheetName}"`));
});
