// Name matching and invoice status rules. Run with: node --test tests/portal.quickbooks.test.cjs
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const root = path.resolve(__dirname, "..");
for (const extension of [".ts", ".tsx"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
};
const { invoiceNames, invoiceState, isDeposit, matchInvoice, namesOwner, paymentCount, projectPayment } = require("../lib/quickbooks/match.ts");
const { reconcile } = require("../lib/smartsheet/mapping.ts");
const { projectAction } = require("../lib/portal/requests.ts");
const project = (_id, name, ...owners) => ({ _id, name, owners });
const PROJECTS = [
  project("phoenix", "GA - The Phoenix", "ReNew REIT"), project("roland", "ESL - Roland Park", "Experience Senior Living"),
  project("longmont", "ESL - Longmont", "Experience Senior Living"), project("in", "IN - Heritage Crossing", "Civitas Senior Healthcare"),
  project("oh", "OH - Heritage Crossing", "Civitas Senior Healthcare"),
];
const match = (names, projects = PROJECTS) => matchInvoice(names, projects).projectId;

test("an invoice links only when client and community both point to one project", () => {
  assert.equal(match(["ReNew REIT", "The Phoenix"]), "phoenix");
  assert.equal(match(["RenewREIT", "Phoenix lobby furnishings"]), "phoenix");
  assert.equal(match(["Experience Senior Living, LLC", "Roland Park"]), "roland");
  assert.equal(match(["ESL", "Longmont"]), "longmont");
  // The community alone, or the client alone, is not enough.
  assert.equal(match(["The Phoenix"]), undefined);
  assert.equal(match(["Harbor Living", "The Phoenix"]), undefined);
  assert.equal(match(["ReNew REIT"]), undefined);
  assert.equal(match([]), undefined);
});
test("two projects that fit equally well are left for a person", () => {
  const result = matchInvoice(["Civitas Senior Healthcare", "Heritage Crossing"], PROJECTS);
  assert.equal(result.projectId, undefined);
  assert.deepEqual(result.candidates, ["in", "oh"]);
  // The short name could mean either phase.
  const phases = [...PROJECTS, project("lake", "The Phoenix at Lake Lanier", "ReNew REIT")];
  assert.equal(match(["ReNew REIT", "The Phoenix"], phases), undefined);
});
test("a partly matching name is suggested, never linked", () => {
  const result = matchInvoice(["Experience Senior Living", "Roland model unit"], PROJECTS);
  assert.deepEqual([result.projectId, result.candidates, result.clientKnown], [undefined, ["roland"], true]);
});
test("one shared word does not make it the same client", () => {
  assert.equal(namesOwner(["Legacy Ridge Partners"], "Legacy Senior Living Ventures"), false);
  assert.equal(namesOwner(["The esl class"], "Experience Senior Living"), false);
});
test("names come from the customer's parents, addresses, memo, notes and custom fields", () => {
  const customers = new Map([["1", { Id: "1", DisplayName: "ReNew REIT", FullyQualifiedName: "ReNew REIT" }], ["2", { Id: "2", DisplayName: "The Phoenix", FullyQualifiedName: "ReNew REIT:The Phoenix", ParentRef: { value: "1" } }]]);
  assert.equal(match(invoiceNames({ Id: "9", CustomerRef: { value: "2", name: "The Phoenix" } }, customers)), "phoenix");
  assert.equal(match(invoiceNames({ Id: "9", CustomerRef: { value: "1", name: "ReNew REIT" }, CustomField: [{ Name: "Community", StringValue: "Phoenix" }] }, customers)), "phoenix");
  assert.equal(match(invoiceNames({ Id: "9", CustomerRef: { value: "1" }, ShipAddr: { Line1: "The Phoenix", City: "Gainesville" } }, customers)), "phoenix");
  // A city is not a community.
  assert.equal(match(invoiceNames({ Id: "9", CustomerRef: { value: "1" }, ShipAddr: { Line1: "1 Main", City: "Phoenix" } }, customers)), undefined);
});
test("invoice states", () => {
  const state = (facts) => invoiceState({ total: 100, balance: 100, due: "2026-12-22", sent: false, ...facts }, "2026-12-22");
  assert.equal(state({}), "draft");
  assert.equal(state({ sent: true }), "sent");
  assert.equal(state({ sent: true, due: "2026-12-21" }), "overdue");
  assert.equal(state({ due: "2026-12-21" }), "draft");
  assert.equal(state({ balance: 40 }), "partial");
  assert.equal(state({ balance: 0 }), "paid");
  assert.equal(state({ total: 0, balance: 0 }), "void");
});
test("project payment counts only invoices that went out, and a paid deposit is not Paid", () => {
  const invoice = (state, deposit = false, payments = 1) => ({ state, deposit, payments });
  assert.equal(projectPayment([]), null);
  assert.equal(projectPayment([invoice("draft"), invoice("void")]), null);
  assert.equal(projectPayment([invoice("sent")]), "Deposit requested");
  assert.equal(projectPayment([invoice("paid", true)]), "Deposit received");
  assert.equal(projectPayment([invoice("paid", true), invoice("sent")]), "Partially paid");
  assert.equal(projectPayment([invoice("paid", true), invoice("paid"), invoice("draft")]), "Paid");
  assert.equal(projectPayment([invoice("paid"), invoice("overdue")]), "Overdue");
  assert.equal(isDeposit({ Id: "1", Line: [{ Amount: 5, Description: "50% deposit for lobby" }] }), true);
  assert.equal(isDeposit({ Id: "1", Line: [{ Amount: 10, Description: "Furnishings" }, { Amount: -5, Description: "Deposit" }] }), false);
  assert.equal(isDeposit({ Id: "1", Line: [{ Amount: 5, Description: "Balance after deposit" }] }), false);
});
test("a part payment is a deposit the first time, and only full payment is Paid", () => {
  const full = (state, payments) => projectPayment([{ state, deposit: false, payments }]);
  assert.equal(full("partial", 1), "Deposit received");
  assert.equal(full("partial", 0), "Deposit received");
  assert.equal(full("partial", 2), "Partially paid");
  assert.equal(full("paid", 1), "Paid");
  assert.equal(full("paid", 2), "Paid");
  assert.equal(projectPayment([{ state: "partial", deposit: true, payments: 1 }]), "Partially paid");
  assert.equal(paymentCount({ Id: "1" }), 0);
  assert.equal(paymentCount({ Id: "1", Deposit: 50, LinkedTxn: [{ TxnId: "4", TxnType: "Estimate" }, { TxnId: "5", TxnType: "Payment" }] }), 2);
});
test("payment terms and a deposit among other charges do not make a deposit invoice", () => {
  const furniture = [{ Amount: 100, Description: "Lobby furniture" }];
  assert.equal(isDeposit({ Id: "1", CustomerMemo: { value: "A 50% deposit is required to begin." }, Line: furniture }), false);
  assert.equal(isDeposit({ Id: "1", CustomerMemo: { value: "50% deposit, balance on delivery" }, Line: furniture }), false);
  assert.equal(isDeposit({ Id: "1", CustomerMemo: { value: "50% deposit" }, Line: furniture }), true);
  assert.equal(isDeposit({ Id: "1", Line: [...furniture, { Amount: 20, Description: "Fabric deposit" }] }), false);
  assert.equal(isDeposit({ Id: "1", CustomerMemo: { value: "Balance due on delivery" }, Line: [{ Amount: 50, Description: "Deposit" }, { Amount: 50, DetailType: "SubTotalLineDetail" }] }), true);
});
test("the sheet's Status does not override payment once QuickBooks decides it", () => {
  const base = { _id: "p", name: "A", payment: "Awaiting Payment", paymentDetail: "Partially paid", scopes: [], documents: [], summary: "" };
  const input = { row: { id: 1, cells: [{ columnId: 1, value: "8. Paid" }] }, columns: [{ id: 1, title: "Status" }], ctx: { orgName: () => null, orgId: () => "x" } };
  assert.equal(reconcile({ ...input, project: { ...base, quickbooks: { payment: "Partially paid", before: { payment: "Awaiting Confirmation" } } } }).project.paymentDetail, "Partially paid");
  assert.equal(reconcile({ ...input, project: base }).project.paymentDetail, "Paid");
});
test("the staff tooltip names QuickBooks as the payment's source", () => {
  const { describeSource, smartsheetHint } = require("../lib/smartsheet/field-hints.ts");
  const sheetSource = { rowNumber: 4, fields: { payment: { state: "sheet", columns: ["Status"] } } };
  const title = (invoices) => describeSource(smartsheetHint("payment"), { scopes: [], sheetSource, invoices }).title;
  assert.equal(title([{ state: "paid" }]), "QuickBooks");
  assert.equal(title([{ state: "draft" }]), "Status, row 4");
  assert.equal(title(undefined), "Status, row 4");
});
test("a client who has paid is not asked for the deposit again", () => {
  const waiting = { scopes: [], documents: [], request: { stage: "Awaiting Deposit" }, payment: "Awaiting Payment", order: "Awaiting Confirmation", install: null };
  assert.match(projectAction(waiting, false).label, /deposit are the next step/);
  assert.match(projectAction({ ...waiting, paymentDetail: "Deposit received" }, false).label, /SBD has your payment/);
});
test("the staff page separates what needs a person", () => {
  const React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
  const { QuickBooksView } = require("../components/portal/QuickBooksPanel.tsx");
  const row = (id, extra) => ({ id, number: id, customer: "ReNew REIT", date: "2026-12-01", due: "", total: 100, balance: 100, state: "sent", emailed: true, marked: false, candidates: [], ...extra });
  const base = { configured: true, connected: true, expired: false, redirectUri: "https://x.test/cb", connectedAt: null, connectedBy: "", lastSyncAt: null, lastError: "", projects: [{ _id: "p", name: "The Phoenix", archived: false }], counts: { matched: 1, review: 1, other: 0, ignored: 0 }, unsent: [row("7", { projectId: "p", state: "draft" })], review: [row("8", { candidates: ["p"] })], matched: [row("7", { projectId: "p", matchedBy: "names" })], other: [], ignored: [] };
  const render = (status, admin) => renderToStaticMarkup(React.createElement(QuickBooksView, { status, admin, busy: false, act() {}, connect() {} }));
  assert.match(render(base, true), /Mark as sent[\s\S]*Need a project[\s\S]*Likely[\s\S]*Matched invoices \(1\)/);
  assert.doesNotMatch(render(base, false), /Disconnect/);
  assert.match(render({ ...base, connected: false }, true), /Connect QuickBooks[\s\S]*|https:\/\/x\.test\/cb/);
  assert.doesNotMatch(render({ ...base, connected: false }, false), /<button/);
});
