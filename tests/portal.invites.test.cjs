const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
const policy = require("../lib/portal/policy.ts");
function route(role = "team", pending = []) {
  const sent = [];
  const mocks = {
    mongodb: {}, "@/lib/db": {},
    "@/lib/portal/policy": policy,
    "@/lib/smartsheet/sync": { pushProjectSafely: async () => "no-row" },
    "@/lib/portal/rate-limit": { rateLimit: async () => {} },
    "@/lib/portal/server": {
      requirePortalActor: async () => ({ id: "staff", email: "staff@example.test", role, memberships: [] }),
      body: async request => request, json: data => data, failure: error => ({ error: error.message, status: error.status }),
    },
    "@/lib/portal/db": { collections: async () => ({ projects: { findOne: async () => ({ _id: "southland", companyId: "company:a" }) }, db: { collection: () => ({ find: () => ({ toArray: async () => pending }) }) } }) },
    "@/lib/portal/accounts": {
      canManageOrganization: async () => {},
      validEmail: input => { if (typeof input !== "string" || !/^[^ @]+@[^ @]+\.[^ @]+$/.test(input)) throw new policy.PortalError("Invalid email"); return input.toLowerCase(); },
      issueToken: async (email, options) => { if (email.startsWith("fail")) throw new policy.PortalError("Email failed"); sent.push({ email, ...options }); },
    },
  };
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync("app/api/portal/organizations/route.ts", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  new Function("require", "module", "exports", code)(id => { if (!(id in mocks)) throw new Error(id); return mocks[id]; }, module, module.exports);
  return { post: module.exports.POST, sent };
}
test("SBD can batch invite project viewers, deduplicating and preserving pending project grants", async () => {
  const { post, sent } = route("team", [{ projectIds: ["earlier"] }]);
  const response = await post({ action: "invite-project", projectId: "southland", emails: ["ONE@example.test", "one@example.test", "two@example.test"] });
  assert.equal(response.results.length, 2);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent[0].projectIds, ["southland", "earlier"]);
  assert.equal(sent[0].role, "member");
});
test("clients cannot use the staff batch-invite endpoint", async () => {
  const client = route("external");
  assert.equal((await client.post({ action: "invite-project", projectId: "southland", emails: ["one@example.test"] })).status, 403);
  assert.equal(client.sent.length, 0);
});
test("validate the full batch before sending and return per-recipient delivery failures", async () => {
  const batch = route();
  assert.ok((await batch.post({ action: "invite-project", projectId: "southland", emails: ["one@example.test", "invalid"] })).error);
  assert.equal(batch.sent.length, 0);
  const result = await batch.post({ action: "invite-project", projectId: "southland", emails: ["fail@example.test", "two@example.test"] });
  assert.deepEqual(result.results.map(item => item.sent), [false, true]);
});
test("a pending account-wide invite cannot silently become a project invite", async () => {
  const batch = route("team", [{}]);
  const result = await batch.post({ action: "invite-project", projectId: "southland", emails: ["one@example.test"] });
  assert.equal(result.results[0].sent, false);
  assert.equal(batch.sent.length, 0);
});
