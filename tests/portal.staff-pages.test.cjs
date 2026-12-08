const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
require.extensions[".ts"] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText, filename);
const policy = require("../lib/portal/policy.ts");
const access = require("../lib/portal/access.ts");
function page(actor) {
  const module = { exports: {} };
  const mocks = {
    "react/jsx-runtime": require("react/jsx-runtime"),
    "next/navigation": { notFound: () => { throw new Error("not-found"); }, redirect: url => { throw new Error(`redirect:${url}`); } },
    "@/lib/portal/server": { currentActor: async () => actor },
    "@/lib/portal/policy": policy, "@/lib/portal/access": access,
    "../page": { default: () => null },
  };
  const code = ts.transpileModule(fs.readFileSync("app/portal/[...path]/page.tsx", "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  new Function("require", "module", "exports", code)(id => mocks[id], module, module.exports);
  return module.exports.default;
}
test("client members and client account admins cannot open staff pages directly", async () => {
  for (const role of ["member", "admin"]) {
    const client = { id: "client", email: "client@example.test", memberships: [{ organizationId: "company:a", role, active: true }] };
    for (const path of [["create"], ["create", "project", "import"], ["create", "company", "scratch"], ["imports"], ["smartsheet"]])
      await assert.rejects(page(client)({ params: { path } }), /not-found/);
    await page(client)({ params: { path: ["documents"] } });
  }
});
test("authorized SBD staff retain direct access and the legacy import redirect", async () => {
  for (const role of ["admin", "team"]) {
    const staff = { id: "staff", email: "staff@example.test", role, portalAccess: true, memberships: [] };
    for (const path of [["create"], ["create", "project", "import"], ["smartsheet"]])
      await page(staff)({ params: { path } });
    await assert.rejects(page(staff)({ params: { path: ["imports"] } }), /redirect:\/portal\/create\/project\/import/);
  }
});
test("signed-out visitors must sign in before accessing staff pages", async () => {
  await assert.rejects(page(null)({ params: { path: ["smartsheet"] } }), /redirect:\/account\/login/);
});
