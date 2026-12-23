const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
const { projectTitle, projectState, placeOf, searchName, splitLocation, statesOf } = require("../lib/portal/names.ts");

// Sheet name, client, location, name shown, state.
const cases = [
  ["MI - American House - Grand Blanc - Renew Reit", "RenewREIT", "Grand Blanc, MI", "American House - Grand Blanc", "MI"],
  ["MI - American House - Livonia - Renew Reit", "RenewREIT", "Livonia, MI", "American House - Livonia", "MI"],
  ["MI - American House - Riverview - Renew Reit", "RenewREIT", "Riverview, MI", "American House - Riverview", "MI"],
  ["MI - American House - Southland - Renew Reit", "RenewREIT", "Taylor, MI", "American House - Southland", "MI"],
  ["The Phoenix at Lake Lanier", "RenewREIT", "Gainesville, GA", "The Phoenix at Lake Lanier", "GA"],
  ["GA - The Phoenix at Lake Lanier - MC BuiltIn Cabinet", "RenewREIT", "Gainesville, GA", "The Phoenix at Lake Lanier - MC BuiltIn Cabinet", "GA"],
  ["GA - The Phoenix at Lake Lanier -AL - (Design Fee - Carpet, Paint)", "RenewREIT", "", "The Phoenix at Lake Lanier - AL (Design Fee - Carpet, Paint)", "GA"],
  ["GA- The Pearl MC - Dallas", "RenewREIT", "Dallas, GA", "The Pearl MC - Dallas", "GA"],
  ["OH - Heritage Crossings ESL Remodel (Memory Care)", "Experience Senior Living", "", "Heritage Crossings ESL Remodel (Memory Care)", "OH"],
  ["IN - Greenwood Demaree Crossings ESL Remodel", "Experience Senior Living", "Greenwood, IN", "Greenwood Demaree Crossings ESL Remodel", "IN"],
];
test("sheet names lose the state and the repeated client, and keep what tells jobs apart", () => {
  for (const [name, client, location, title, state] of cases) {
    assert.equal(projectTitle({ name, location }, client), title);
    assert.equal(projectState({ name, location }), state, name);
  }
});
test("only the client's own name is dropped, wherever it follows the community", () => {
  assert.equal(projectTitle({ name: "TX - Oak Hill - Renew Reit (Memory Care)" }, "RenewREIT"), "Oak Hill (Memory Care)");
  assert.equal(projectTitle({ name: "TX - Oak Hill - Renew Reit - MC" }, "RenewREIT"), "Oak Hill - MC");
  assert.equal(projectTitle({ name: "MI - American House - Livonia" }, "American House"), "American House - Livonia");
  assert.equal(projectTitle({ name: "MI - Oak Hill - American House Livonia" }, "American House"), "Oak Hill - American House Livonia");
  assert.equal(projectTitle({ name: "TX - Renew Reit" }, "RenewREIT"), "Renew Reit");
  assert.equal(projectTitle({ name: "MI - American House - Livonia - Renew Reit" }), "American House - Livonia - Renew Reit");
});
test("letters that are not a state stay in the name", () => {
  assert.equal(projectTitle({ name: "MC - Oak Hill", location: "Dallas, TX" }), "MC - Oak Hill");
  assert.equal(projectTitle({ name: "CO-OP House", location: "Dallas, TX" }), "CO-OP House");
  assert.equal(projectTitle({ name: "GA-The Pearl", location: "Dallas, GA" }), "The Pearl");
  // Assisted living in Texas, not a project in Alabama.
  assert.equal(projectTitle({ name: "AL - Oak Hill", location: "Dallas, TX" }), "AL - Oak Hill");
  assert.equal(projectState({ name: "AL - Oak Hill", location: "Dallas, TX" }), "TX");
  assert.equal(projectState({ name: "AL - Oak Hill", location: "Mobile, AL" }), "AL");
  assert.equal(projectTitle({ name: "Winston-Salem Commons" }), "Winston-Salem Commons");
});
test("the state is read from a location however it is written", () => {
  assert.deepEqual(splitLocation("Grand Blanc, MI 48439"), { city: "Grand Blanc", state: "MI" });
  assert.deepEqual(splitLocation("Atlanta, Georgia"), { city: "Atlanta", state: "GA" });
  assert.deepEqual(splitLocation("Dallas TX"), { city: "Dallas", state: "TX" });
  assert.deepEqual(splitLocation("GA"), { city: "", state: "GA" });
  assert.deepEqual(splitLocation("Dallas"), { city: "Dallas", state: "" });
  assert.deepEqual(splitLocation(""), { city: "", state: "" });
  assert.deepEqual(splitLocation(undefined), { city: "", state: "" });
});
test("projects are found by either name, by state, and listed by state", () => {
  const project = { name: "MI - American House - Livonia - Renew Reit", title: "American House - Livonia", state: "MI", location: "Livonia, MI" };
  for (const term of ["American House - Livonia", "MI - American", "Renew Reit", "Michigan"]) assert.ok(searchName(project).includes(term), term);
  assert.deepEqual(statesOf([project, { name: "GA - A", location: "" }, { name: "B", location: "" }]), ["GA", "MI"]);
  assert.equal(placeOf({ name: "GA - A", location: "" }), "Georgia");
  assert.equal(placeOf({ name: "GA - A", location: "Gainesville" }), "Gainesville, GA");
});
