const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const compile = file => ts.transpileModule(fs.readFileSync(file,"utf8"),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020}}).outputText;
require.extensions[".ts"] = (mod,file) => mod._compile(compile(file),file);
const { projectRoot, requireInside, overlaps } = require("../lib/sharepoint/boundary.ts");
const { classifyFile, sourcePath } = require("../lib/sharepoint/files.ts");
const { imageType, mediaPath } = require("../lib/public-media.ts");
const { canAccessPortalPreview } = require("../lib/portal/access.ts");
const base = "https://seniorbydesign.sharepoint.com/sites/SBDFiles/Shared%20Documents/Comm%20-%20Remodels";
test("a company folder, another client or a sibling project cannot supply files", () => {
  const check = folder => projectRoot(base + folder,"MI - American House - Southland - Renew Reit","RenewREIT");
  const root = check("/ReNew%20REIT/Southland");
  assert.throws(() => check("/ReNew%20REIT"));
  assert.throws(() => check("/Other/Southland"));
  assert.throws(() => check("/ReNew%20REIT/Livonia"));
  assert.throws(() => requireInside(root,base + "/ReNew%20REIT/Southland2/File.pdf"));
  requireInside(root,base + "/ReNew%20REIT/Southland/Presentations/File.pdf");
  assert.ok(overlaps(root,base + "/ReNew%20REIT"));
  assert.ok(overlaps(root,base + "/ReNew%20REIT/Southland/Room"));
});
test("financial files cannot inherit automatic publication", () => {
  for (const name of ["Invoice_2026.pdf","Payment statement.pdf","Receipt.pdf"])
    assert.equal(classifyFile(name,"/Share External/").category,"");
  assert.equal(classifyFile("Presentation.pdf","/Contracts/").category,"Contracts");
});
test("media is limited to public image storage and matching signatures", () => {
  const host = "https://ojowr6s1wfyjdusl.public.blob.vercel-storage.com";
  assert.equal(mediaPath(host + "/images/team/a.jpg").type,"image/jpeg");
  assert.equal(mediaPath(host + "/images/team/a.html"),undefined);
  assert.equal(mediaPath(host + "/other/a.jpg"),undefined);
  assert.equal(mediaPath(host.replace(".public.",".private.") + "/images/team/a.jpg"),undefined);
  assert.equal(imageType("a.jpg",Buffer.from("not an image")),undefined);
  assert.equal(imageType("a.png",Buffer.from("89504e470d0a1a0a","hex")),"image/png");
});
test("staff access requires an explicit grant", () => {
  assert.equal(canAccessPortalPreview({email:"ryanschumacher@themediashop.co",role:"admin"}),false);
});
