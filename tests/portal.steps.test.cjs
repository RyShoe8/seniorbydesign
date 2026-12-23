// The steps after a quote goes out: budget, final approval, contract, release to order, bill of lading and truck.
// Run with: node --test tests/portal.steps.test.cjs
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
const { decidingScopes, finallyApproved, missingBeforeRelease, pipelineGroups, pipelineGroupIndex, projectAction, projectStage, projectWorkflow, stageLabel } = require("../lib/portal/requests.ts");
const { guessKind, quoteHistory, quotesSkipped, quotesStatus } = require("../lib/portal/quotes.ts");
const { operationalFields, quickUpdate } = require("../lib/portal/project-fields.ts");
const { clientChanges, clientView } = require("../lib/portal/client-updates.ts");
const { visibleEvents } = require("../lib/portal/visibility.ts");
const { reconcile } = require("../lib/smartsheet/mapping.ts");

const doc = (id) => ({ id, name: `${id}.pdf`, category: "Quotes", historical: false });
const scope = (changes = {}) => ({ code: "ALL", label: "Whole project", quote: "747", approval: "Approved", revision: 1, revisionConfirmed: true, documentId: "d1", ...changes });
const project = (changes = {}) => ({ _id: "p", name: "Phoenix", scopes: [], documents: [doc("d1"), doc("d2")], request: { stage: "Quote in Progress", presentation: "Not started" }, payment: "Awaiting Confirmation", order: "Awaiting Confirmation", install: null, ...changes });
const step = (value) => pipelineGroups[pipelineGroupIndex(value)].label;
const atStage = (stage, changes = {}) => project({ request: { stage, presentation: "Not started" }, ...changes });

test("a sheet Status of Approved leads to contract and deposit, and nobody is told that SBD is ordering", () => {
  const approved = atStage("Awaiting Deposit");
  assert.equal(step(approved), "Contract & deposit");
  assert.deepEqual(projectWorkflow(approved).map((s) => s.state), ["done", "done", "done", "done", "current", "pending", "pending"]);
  assert.match(projectAction(approved, false).label, /preparing your contract and deposit/);
  assert.equal(projectAction(approved, true).owner, "sbd");
  const invoiced = { ...approved, payment: "Awaiting Payment", paymentDetail: "Deposit requested" };
  assert.equal(projectAction(invoiced, false).owner, "client");
  const paid = { ...approved, payment: "Paid", paymentDetail: "Paid", milestones: { contractSigned: "2026-12-01" } };
  assert.equal(step(paid), "Contract & deposit");
  assert.match(projectAction(paid, true).label, /Release to order/);
  assert.doesNotMatch(projectAction(paid, false).label, /ordering your/);
  assert.match(projectAction({ ...paid, milestones: { ...paid.milestones, released: "2026-12-02" } }, false).label, /ordering your furnishings/);
});

test("orders already under way count as released", () => {
  assert.equal(step(atStage("Awaiting Deposit", { order: "Ordered" })), "Ordering");
});

test("approving a budget leads to the presentation, and only the final quote leads to the contract", () => {
  const budget = project({ scopes: [scope({ kind: "budget", approval: "Needs Approval" })] });
  assert.equal(step(budget), "Budget");
  assert.match(projectAction(budget, false).label, /approve your budget/);
  const agreed = project({ scopes: [scope({ kind: "budget" })] });
  assert.equal(step(agreed), "Presentation");
  assert.equal(finallyApproved(agreed), false);
  assert.equal(quotesStatus(agreed, true), "Budget approved");
  assert.match(projectAction(agreed, false).label, /preparing your presentation/);
  assert.match(projectAction({ ...agreed, request: { ...agreed.request, presentation: "Presented" } }, true).label, /Send the final quote/);
  const final = project({ scopes: [scope({ kind: "budget" }), scope({ kind: "final", quote: "801", documentId: "d2", approval: "Needs Approval" })] });
  assert.equal(step(final), "Final approval");
  final.scopes[1].approval = "Approved";
  assert.deepEqual(decidingScopes(final).map((s) => s.quote), ["801"]);
  assert.equal(step(final), "Contract & deposit");
  assert.equal(stageLabel(final), "Contract & deposit");
});

test("a final quote for one part doesn't stand in for another part's budget", () => {
  const parts = project({ scopes: [scope({ code: "MC", kind: "budget" }), scope({ code: "AL", quote: "801", kind: "final" })] });
  assert.equal(finallyApproved(parts), false);
});

test("quotes approved before budgets were told apart still count as the final approval", () => {
  assert.equal(step(atStage("Awaiting Approval", { scopes: [scope()] })), "Contract & deposit");
  assert.equal(step(atStage("Presentation", { scopes: [scope()] })), "Presentation");
});

test("the send window only picks budget or final when the project makes it clear", () => {
  assert.equal(guessKind(project(), "747"), "");
  assert.equal(guessKind(project({ scopes: [scope({ kind: "budget" })] }), "747"), "final");
  assert.equal(guessKind(project({ scopes: [scope({ kind: "budget", approval: "Needs Approval", changesRequested: true })] }), "747"), "budget");
});

test("history names the budget and the final quote apart, even with one number", () => {
  const at = (n) => `2026-12-0${n}T12:00:00Z`;
  const events = [["send-quote", "budget"], ["approve", "budget"], ["send-quote", "final"], ["approve", "final"]].map(([action, kind], i) => ({ _id: String(i), action, kind, quote: "747", at: at(i + 1) }));
  assert.deepEqual(quoteHistory(project({ scopes: [scope({ kind: "final" })] }), events, false).slice(-4).map((s) => s.title),
    ["SBD sent budget 747 to you", "You approved budget 747", "SBD sent final quote 747 to you", "You approved final quote 747"]);
});

test("orders wait for the final approval and the release, and the history says what was missing", () => {
  const p = project({ scopes: [scope({ kind: "budget" })] });
  assert.throws(() => operationalFields({ orderDetail: "POs placed" }, p, false), /final approval/);
  p.scopes = [scope({ kind: "final" })];
  assert.throws(() => operationalFields({ orderDetail: "POs placed" }, p, false), /Release this project/);
  assert.deepEqual(missingBeforeRelease(p), ["the signed contract", "the deposit"]);
  assert.equal(quickUpdate(p, "released", "2026-12-02", false), "Released to order on December 2, 2026, before the signed contract and the deposit");
  assert.equal(projectStage(p), "Ordering");
  operationalFields({ orderDetail: "POs placed" }, p, false);
  const undone = project({ scopes: [scope({ kind: "final" })], milestones: { released: "2026-12-02" } });
  quickUpdate(undone, "released", "", false);
  assert.equal(projectStage(undone), "Awaiting Deposit");
});

test("dates: only the bill of lading can be planned ahead, and a plan doesn't count as done", () => {
  const p = atStage("Procurement");
  assert.throws(() => quickUpdate(p, "truckLoaded", "2999-01-01", false), /hasn't come yet/);
  assert.throws(() => quickUpdate(p, "truckLoaded", "soon", false), /enter a valid date/);
  quickUpdate(p, "bolFinal", "2999-01-01", false);
  assert.doesNotMatch(projectAction(p, true).label, /Bill of lading is final/);
  quickUpdate(p, "bolFinal", "2026-12-01", false);
  assert.match(projectAction(p, true).label, /Load the truck/);
  assert.doesNotMatch(projectAction(p, false).label, /lading/i);
  quickUpdate(p, "truckLoaded", "2026-12-02", false);
  assert.equal(step(p), "Delivery & install");
  assert.match(projectAction(p, false).label, /on their way/);
});

test("clients are emailed once about the release and the truck, never about the bill of lading", () => {
  const p = atStage("Procurement"), before = clientView(p);
  p.milestones = { released: "2026-12-01", bolFinal: "2026-12-02", truckLoaded: "2026-12-03", contractSigned: "2026-11-30" };
  assert.equal(clientChanges(before, clientView(p)).lines.length, 2);
  const told = clientView(p);
  p.milestones.truckLoaded = "2026-12-04";
  assert.deepEqual(clientChanges(told, clientView(p)).lines, []);
  assert.deepEqual(visibleEvents([{ action: "warehouse-updated", note: "Bill of lading final" }], [], false), []);
});

test("contract and bill of lading come from the sheet, and clearing the cell clears them", () => {
  const columns = ["Community Name", "FFE Contract Executed", "BOL Complete Date"].map((title, i) => ({ id: i + 1, title }));
  const ctx = { orgName: () => null, orgId: () => "" };
  const row = (contract, bol) => ({ id: 1, cells: [{ columnId: 1, value: "Phoenix" }, { columnId: 2, value: contract }, { columnId: 3, value: bol }] });
  const read = (p, snapshot, contract, bol) => reconcile({ project: p, snapshot, row: row(contract, bol), columns, ctx });
  const first = read(project(), { name: "Phoenix" }, true, "2026-12-10");
  assert.deepEqual(first.project.milestones, { contractSigned: "yes", bolFinal: "2026-12-10" });
  assert.deepEqual(first.cells, []);
  assert.deepEqual(read(first.project, first.snapshot, false, null).project.milestones, {});
  // Text that isn't a yes or a date says nothing; an unreadable date is reported.
  const odd = read(project(), { name: "Phoenix" }, "N/A", "12/??/26");
  assert.equal(odd.project.milestones, undefined);
  assert.match(odd.issues[0], /not a date the portal can read/);
  // A date typed in the portal survives a blank cell.
  const typed = read(project({ milestones: { contractSigned: "2026-12-01" } }), { name: "Phoenix" }, null, null);
  assert.equal(typed.project.milestones.contractSigned, "2026-12-01");
});

test("a project has nothing to send once staff skip its last quote file, until another arrives", () => {
  const skipped = { ...doc("d1"), removed: true, skipped: true }, turnedDown = { ...doc("d2"), removed: true };
  assert.equal(quotesSkipped(project({ documents: [skipped, doc("d2")] })), false, "one file is still waiting");
  assert.equal(quotesSkipped(project({ documents: [skipped, turnedDown] })), true);
  assert.equal(quotesSkipped(project({ documents: [turnedDown] })), false, "a file from another project in a shared folder isn't a decision about this quote");
  assert.equal(quotesSkipped(project({ documents: [] })), false);
  assert.equal(quotesSkipped(project({ documents: [skipped, doc("d3")] })), false, "a new file brings it back");
});
