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
test("staff codes expire, are single-use and bind to the account session version", async () => {
  const previous = process.env.NEXTAUTH_SECRET;
  process.env.NEXTAUTH_SECRET = "test-secret";
  let record, code;
  const collection = {
    updateOne: async (where,update) => { record = {...where,...update.$set}; },
    deleteOne: async query => {
      if (!record || record._id !== query._id || record.digest !== query.digest || record.expiresAt <= query.expiresAt.$gt) return {deletedCount:0};
      record = null; return {deletedCount:1};
    },
  };
  const mocks = {crypto:require("crypto"),"../db":{getDb:async()=>({collection:()=>collection})},"../brevo":{sendTransactionalEmail:async (_,subject,html)=>{code=html.match(/\d{6}/)[0];}},"./rate-limit":{rateLimit:async()=>{}}};
  const out={};
  new Function("require","exports",compile("lib/portal/staff-code.ts"))(id=>mocks[id],out);
  const verify = (input,version=1)=>out.verifyStaffCode("id","staff@example.test",version,input);
  try {
    await assert.rejects(verify(),/StaffCodeRequired/);
    assert.equal(await verify(code,2),false);
    assert.equal(await verify(code),true);
    assert.equal(await verify(code),false);
    await assert.rejects(verify(),/StaffCodeRequired/);
    record.expiresAt=new Date(0);
    assert.equal(await verify(code),false);
  } finally { if(previous===undefined) delete process.env.NEXTAUTH_SECRET; else process.env.NEXTAUTH_SECRET=previous; }
});
