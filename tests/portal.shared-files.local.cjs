// Several projects of one client sharing a SharePoint folder: files are suggested, and arrive only once approved.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
let MongoMemoryReplSet;
try { ({ MongoMemoryReplSet } = require("mongodb-memory-server")); }
catch { ({ MongoMemoryReplSet } = require(path.join(process.env.SBD_TEST_MODULES || path.join(require("node:os").tmpdir(), "sbd-portal-test-tools", "node_modules"), "mongodb-memory-server"))); }
const root = path.resolve(__dirname, "..");
const load = Module._load;
Module._load = function (id, parent, main) {
  if (/portal\/file-store$|^\.\/file-store$/.test(id)) return { storeFile: async (_, hash) => `blob:${hash}` };
  return load.call(this, id, parent, main);
};
for (const extension of [".ts", ".tsx"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText, filename);
};

// A small stand-in for the library: folders and files by id, and the list of changes Microsoft would report.
const items = {}, LIBRARY = "Comm - Remodels";
const put = (id, parent, name, bytes) => { items[id] = { id, parent, name, bytes, eTag: `${id}-${(items[id]?.n || 0) + 1}`, n: (items[id]?.n || 0) + 1 }; return id; };
const pathOf = (id) => (items[id].parent ? `${pathOf(items[id].parent)}/` : "") + items[id].name;
const byPath = (wanted) => Object.keys(items).find((id) => pathOf(id) === wanted);
const view = (id) => {
  const { name, bytes, eTag, parent } = items[id];
  return { id, name, eTag, size: bytes?.length, webUrl: "x", lastModifiedDateTime: "2026-12-22T00:00:00Z", ...(bytes ? { file: { mimeType: "application/pdf" } } : { folder: {} }),
    parentReference: { id: parent, path: `/drives/drive/root:${parent ? `/${pathOf(parent).split("/").map(encodeURIComponent).join("/")}` : ""}` } };
};
let changes = [], calls = [], failure = null, hold = null;
const realFetch = global.fetch;
global.fetch = async (url, init = {}) => {
  url = String(url);
  if (url.includes("login.microsoftonline.com")) return Response.json({ access_token: "token" });
  if (url.startsWith("https://download.test/")) return new Response(items[url.split("/").pop()].bytes);
  if (!url.startsWith("https://graph.microsoft.com/v1.0/")) return realFetch(url, init);
  const route = decodeURIComponent(url.slice("https://graph.microsoft.com/v1.0/".length));
  calls.push(route);
  if (hold) await hold;
  if (route.startsWith("sites/")) return Response.json({ id: route.endsWith("/drive") ? "drive" : "site" });
  if (failure?.when.test(route)) return Response.json({ error: { code: "x" } }, { status: failure.status, headers: failure.headers });
  if (route.includes("/root/delta")) {
    const value = route.includes("token=latest") ? [] : changes.map((id) => { const { parentReference, ...item } = view(id); return { ...item, parentReference: { id: parentReference.id } }; });
    changes = [];
    return Response.json({ value, "@odata.deltaLink": "https://graph.microsoft.com/v1.0/drives/drive/root/delta?token=next" });
  }
  const [target, query = ""] = route.split("?");
  const kids = target.endsWith("/children"), content = target.endsWith("/content");
  const body = target.replace(/:?\/(children|content)$/, "");
  const id = body.includes("root:/") ? byPath(body.split("root:/")[1]) : body.split("/items/")[1];
  if (!items[id]) return Response.json({ error: { code: "itemNotFound" } }, { status: 404 });
  if (content) return new Response(null, { status: 302, headers: { location: `https://download.test/${id}` } });
  if (kids) return Response.json({ value: Object.keys(items).filter((key) => items[key].parent === id).map(view) });
  return Response.json(view(id));
};
const pdf = (text) => Buffer.from(`%PDF-1.7 ${text}`);

test("suggestions come from quote numbers first, then the words that set a project apart", () => {
  const { suggestProject } = require("../lib/sharepoint/sort.ts");
  const three = [
    { id: "cab", name: "GA - The Phoenix at Lake Lanier - MC BuiltIn Cabinet", quotes: ["816"] },
    { id: "fee", name: "GA - The Phoenix at Lake Lanier -AL - (Design Fee - Carpet, Paint)", quotes: [] },
    { id: "main", name: "The Phoenix at Lake Lanier", quotes: ["689", "664"] },
  ];
  const pick = (path, projects = three) => suggestProject(path, projects).projectId;
  assert.equal(pick("Quotes/Phoenix Quote 816 REV 2 10.20.26.pdf"), "cab");
  assert.equal(pick("Quotes/Renew Reit_Quote_664.pdf"), "main");
  assert.equal(pick("Quote 689/Scope.pdf"), "main", "the folder's number counts");
  assert.equal(pick("Quotes/MC Cabinet Quote 689.pdf"), "main", "a number beats words");
  assert.equal(pick("Quotes/Quote 900.pdf"), null, "an unknown quote number is left to staff");
  assert.equal(pick("Quotes/Quote 689 and 816.pdf"), null);
  assert.equal(pick("Built-In Drawings.pdf"), "cab");
  assert.equal(pick("Carpet & Paint/Schedule.pdf"), "fee");
  assert.equal(pick("Lanier AL & MC FFE Presentation.pdf"), null, "fits two projects equally");
  assert.equal(pick("Memory Care Floor Plan.pdf"), "cab");
  assert.equal(pick("SBD Agreement 6-8-2016.pdf"), "main", "dates are not quote numbers");
  // Once the imported project is gone, its rows are projects of their own and there is no main one.
  const four = [three[0], three[1], { id: "alffe", name: "GA - The Phoenix at Lake Lanier - AL - FF&E", quotes: ["689"] }, { id: "mcffe", name: "GA - The Phoenix at Lake Lanier - MC - FF&E", quotes: ["664"] }];
  assert.equal(pick("The Phoenix at Lake Lanier MC FFE Presentation Rev. 1 7-2-26.pdf", four), "mcffe");
  assert.equal(pick("Phoenix AL FFE Presentation.pdf", four), "alffe");
  assert.equal(pick("Phoenix FFE Presentation.pdf", four), null);
  assert.equal(pick("SBD Agreement.pdf", four), null);
});

test("the real Phoenix folder: newest versions once, the other care type ruled out, and the reason that decided it", () => {
  const { sortFiles } = require("../lib/sharepoint/shared.ts");
  const { classifyFile, sourceUrl, SOURCE_ROOT } = require("../lib/sharepoint/files.ts");
  const root = `${SOURCE_ROOT}/ReNew REIT/Phoenix at Lake Lanier`;
  const project = (_id, name, quote) => ({ _id, name, scopes: [], documents: [], request: quote ? { quoteReference: quote } : undefined });
  const sharing = [
    project("mc", "GA - The Phoenix at Lake Lanier - MC - FF&E", "664"), project("al", "GA - The Phoenix at Lake Lanier -AL - FF&E", "689"),
    project("cab", "GA - The Phoenix at Lake Lanier - MC BuiltIn Cabinet"), project("fee", "GA - The Phoenix at Lake Lanier -AL - (Design Fee - Carpet, Paint)"),
  ];
  const june = "Presentations/The Phoenix at Lake Lanier MC FFE Presentation 6-9-26.pdf", rev3 = "Presentations/The Phoenix Lake Lanier MC  FFE Presentation REV 3 .pdf";
  const q664 = "Quotes/ReNew Reit - SBD GA - The Phoenix @ Lake Lanier REV 2 Quote 664 - 4.27.26.pdf", q664old = "Quotes/Renew Reit SBD - GA The Phoenix at Lake Lanier MC - Quote 664 - 4.27.26.pdf";
  const paths = [
    "_2968 LAKE LANIER FFE FLOOR PLAN - MC.pdf", "_2968 LAKE LANIER FFE FLOOR PLAN - AL-MC.pdf", "The Phoenix AL Logistics Quote.xlsx", "The Phoenix Lake Lanier MC  Window Treatment Workorder.pdf",
    "Architectural/_2968 LAKE LANIER ALF ARCH 15 0505.pdf", "Architectural/_2968 LAKE LANIER FFE FLOOR PLAN.pdf", "Architectural/A1.pdf",
    "Contracts/SBD FFE Agreement Phoenix Lake Lanier MC with Ex A -Executed  07.15.2026.pdf",
    june, "Presentations/The Phoenix at Lake Lanier MC FFE Presentation Rev. 1 7-2-26.pdf", "Presentations/The Phoenix Lake Lanier MC  FFE Presentation REV 2 .pdf", rev3,
    "Presentations/The Phoenix Lake Lanier  AL & MC  FFE Presentation REV 3.pdf", q664, q664old, "Quotes/ReNew Reit - SBD GA - The Phoenix @ Lake Lanier Art Plan.pdf",
    "Quotes/ReNew Reit -GA The Phoenix @ Lake Lanier AL - SBD- Quote 689 6.5.26.pdf", "Share External/The Phoenix at Lake Lanier MC FFE Presentation 6-9-26.pdf",
  ];
  const files = paths.map((path, at) => {
    const steps = path.split("/"), name = steps.pop();
    return { name, url: sourceUrl(`${root}/${path}`), category: classifyFile(name, steps.join("/")).category, reason: "", size: name.includes("6-9-26") ? 500 : 1000 + at, // The original quote was touched after REV 2 was saved: the revision in the name still decides.
      modified: path === q664old ? "2026-08-01T00:00:00Z" : "2026-07-01T00:00:00Z" };
  });
  const run = (id, choices = []) => {
    const list = sortFiles(sharing.find((entry) => entry._id === id), sharing, files, choices, root);
    return { of: (path) => list[paths.indexOf(path)], suggested: list.filter((file) => file.state === "waiting" && file.suggestion.projectId === id).map((file) => paths[list.indexOf(file)]), older: list.filter((file) => file.state === "older").length };
  };
  const mc = run("mc");
  assert.deepEqual(mc.suggested, ["_2968 LAKE LANIER FFE FLOOR PLAN - MC.pdf", paths[7], rev3, q664], "9 suggestions become 4");
  assert.equal(mc.older, 5);
  assert.deepEqual(mc.of(june).instead, { name: files[paths.indexOf(rev3)].name, folder: "Presentations", copy: false, approved: false });
  assert.deepEqual([mc.of(paths.at(-1)).instead.copy, mc.of(paths.at(-1)).instead.folder], [true, "Presentations"]);
  assert.equal(mc.of(q664old).state, "older");
  assert.equal(mc.of(rev3).suggestion.reason, "“MC” and “FF&E” in the name");
  assert.deepEqual([mc.of("The Phoenix AL Logistics Quote.xlsx").state, mc.of("The Phoenix AL Logistics Quote.xlsx").suggestion.notFor.reason], ["elsewhere", "“AL” in the name"]);
  assert.equal(run("al").of("The Phoenix AL Logistics Quote.xlsx").state, "unsure", "two AL projects: staff choose, if they want to");
  assert.equal(run("fee").of("The Phoenix Lake Lanier MC  Window Treatment Workorder.pdf").state, "elsewhere");
  for (const id of ["mc", "al"]) assert.equal(run(id).of("_2968 LAKE LANIER FFE FLOOR PLAN - AL-MC.pdf").state, "unsure", "a file for both is ruled out for neither");
  // Rejecting the newest brings the one before it forward. Rejecting a file settles its copy too.
  const choice = (path, value) => ({ _id: path, projectId: "mc", path: `${root}/${path}`, kind: "file", choice: value, by: "s", at: new Date() });
  assert.ok(run("mc", [choice(rev3, "rejected")]).suggested.includes("Presentations/The Phoenix Lake Lanier MC  FFE Presentation REV 2 .pdf"));
  const copy = run("mc", [choice(june, "rejected")]).of(paths.at(-1));
  assert.deepEqual([copy.state, copy.instead.copy], ["older", true]);
  assert.equal(run("mc", [choice(rev3, "approved")]).of(june).instead.approved, true);
});

test("the real Design Fee project: one suggestion, five files to take out, and nothing else to decide", () => {
  const { sortFiles } = require("../lib/sharepoint/shared.ts");
  const { classifyFile, sourceUrl, SOURCE_ROOT } = require("../lib/sharepoint/files.ts");
  const root = `${SOURCE_ROOT}/ReNew REIT/Phoenix at Lake Lanier`;
  const proposal = "SBD_ReNew Reit_The Phoenix Design Proposal 040226.pdf", rev3 = "Share External/_2968 LAKE LANIER DESIGN PLANS REV.3.pdf";
  const furniture = [
    "_2968 LAKE LANIER FFE FLOOR PLAN - AL-MC.pdf", "_2968 LAKE LANIER FFE FLOOR PLAN - MC.pdf", "Architectural/_2968 LAKE LANIER FFE FLOOR PLAN.pdf",
    "Presentations/The Phoenix at Lake Lanier MC FFE Presentation Rev. 1 7-2-26.pdf", "Presentations/The Phoenix Lake Lanier  AL & MC  FFE Presentation REV 3.pdf",
  ];
  const plans = ["REV.1", "REV.2pdf"].map((rev) => `Architectural/_2968 LAKE LANIER DESIGN PLANS ${rev}.pdf`).concat("Architectural/_2968 LAKE LANIER DESIGN PLANS.pdf");
  const june = ["Presentations", "Share External"].map((folder) => `${folder}/The Phoenix at Lake Lanier MC FFE Presentation 6-9-26.pdf`);
  const unsure = [
    "The Phoenix AL Logistics Quote.xlsx", ...["ARCH", "ELEC", "MECH", "STRUCT"].map((part) => `Architectural/_2968 LAKE LANIER ALF ${part} 15 0505.pdf`),
    "Architectural/A1.pdf", "Architectural/Lake Lanier A1 SGFT.pdf", "Quotes/ReNew Reit - SBD GA - The Phoenix @ Lake Lanier Art Plan.pdf",
  ];
  const paths = [proposal, rev3, ...furniture, ...plans, ...june, ...unsure];
  const files = paths.map((path, at) => {
    const steps = path.split("/"), name = steps.pop();
    return { name, url: sourceUrl(`${root}/${path}`), category: classifyFile(name, steps.join("/")).category, reason: "", size: 1000 + at, modified: "2026-07-01T00:00:00Z" };
  });
  const doc = (path, extra = {}) => ({ id: path, name: path.split("/").pop(), url: sourceUrl(`${root}/${path}`), category: furniture.includes(path) ? "Presentations" : "Documents", historical: false, ...extra });
  const named = (_id, name, documents = []) => ({ _id, name: `GA - The Phoenix at Lake Lanier ${name}`, scopes: [], documents });
  const documents = [...furniture.map((path) => doc(path)), doc(june[0], { historical: true, category: "Presentations" }), doc(rev3, { sourceRev: 3 })];
  const run = (fee, scanned = files, choices = []) => {
    const list = sortFiles(fee, [fee, named("mc", "- MC - FF&E"), named("cab", "- MC BuiltIn Cabinet"), named("al", "- AL - FF&E")], scanned, choices, root);
    return { is: (state) => list.filter((file) => file.state === state).map((file) => file.path.slice(root.length + 1)), of: (path) => list.find((file) => file.path === `${root}/${path}`) };
  };
  const project = (changes = {}) => ({ ...named("fee", "-AL - (Design Fee - Carpet, Paint)", documents), ...changes }), fee = run(project());
  assert.deepEqual(fee.is("waiting"), [proposal]);
  assert.deepEqual(fee.is("misplaced"), furniture);
  assert.deepEqual(fee.is("older"), plans);
  assert.equal(fee.of(plans[1]).instead.name, "_2968 LAKE LANIER DESIGN PLANS REV.3.pdf");
  assert.deepEqual(fee.is("unsure"), unsure);
  assert.deepEqual(fee.is("elsewhere"), june, "earlier versions go with the current one, so they are not asked about");
  // The newer version still counts when it is in the project but no longer in the folder, and stops counting once it is taken out.
  const gone = files.filter((file) => !file.name.includes("REV.3"));
  assert.deepEqual(run(project(), gone).is("older"), plans);
  assert.deepEqual(run(project({ documents: [] }), gone).is("waiting"), [proposal, plans[1]]);
  // Two unrelated files that only share a general name are not versions of each other.
  const twins = ["Carpet/Schedule.pdf", "Paint/Schedule.pdf"].map((path, at) => ({ name: "Schedule.pdf", url: sourceUrl(`${root}/${path}`), category: "", reason: "", size: at, modified: `2026-0${at + 1}-01T00:00:00Z` }));
  assert.equal(run(project(), twins).is("waiting").length, 2);
  // A file the client was sent as a quote is never offered.
  assert.deepEqual(run(project({ scopes: [{ code: "AL", quote: "1", documentId: furniture[0] }] })).is("misplaced"), furniture.slice(1));
  // Kept or taken out: not asked about again.
  const choice = (path, value) => ({ _id: path, projectId: "fee", path: `${root}/${path}`, kind: "file", choice: value, by: "s", at: new Date() });
  assert.deepEqual(run(project(), files, [choice(furniture[0], "approved"), choice(furniture[1], "rejected")]).is("misplaced"), furniture.slice(2));
});

test("AL and IL are read as states where a project's name starts with one", () => {
  const { suggestProject } = require("../lib/sharepoint/sort.ts");
  const two = [{ id: "mc", name: "IL - Sugar Fork - MC", quotes: [] }, { id: "ind", name: "IL - Sugar Fork - IL", quotes: [] }];
  assert.equal(suggestProject("IL - Sugar Fork Floor Plan.pdf", two).notFor, undefined);
});

test("files in a shared folder wait for staff", async (t) => {
  const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  Object.assign(process.env, { MONGODB_URI: mongo.getUri(), SHAREPOINT_TENANT_ID: "tenant", SHAREPOINT_CLIENT_ID: "app", SHAREPOINT_CLIENT_SECRET: "fake-for-tests" });
  const { collections } = require("../lib/portal/db.ts");
  const clientPromise = require("../lib/mongodb.ts");
  const { syncChangedFiles, checkedProjectFolder, folderIndex } = require("../lib/sharepoint/auto.ts");
  const { decideFiles, reviewFiles } = require("../lib/sharepoint/shared.ts");
  const { visibleDocuments } = require("../lib/portal/visibility.ts");
  t.after(async () => { await (await (clientPromise.default || clientPromise)()).close(); await mongo.stop(); });
  const c = await collections(), staff = { id: "s", email: "staff@example.test", memberships: [] };
  const ROOT = "/sites/SBDFiles/Shared Documents/Comm - Remodels/ReNew REIT/Phoenix at Lake Lanier";
  put("lib", null, LIBRARY); put("renew", "lib", "ReNew REIT"); put("harbor", "renew", "Harbor House");
  put("lanier", "renew", "Phoenix at Lake Lanier"); put("quotes", "lanier", "Quotes"); put("carpet", "lanier", "Carpet and Paint");
  put("q816", "quotes", "Quote 816.pdf", pdf("816")); put("q689", "quotes", "Quote 689.pdf", pdf("689"));
  put("plan", "carpet", "Floor Plan.pdf", pdf("plan")); put("both", "lanier", "AL MC FFE Presentation.pdf", pdf("both"));
  put("hp", "harbor", "Harbor Presentation.pdf", pdf("harbor"));
  await c.organizations.insertMany([{ _id: "renew", name: "ReNew REIT", type: "company", active: true }, { _id: "other", name: "Other Living", type: "company", active: true }]);
  const project = (_id, name, extra = {}) => ({ _id, companyId: "renew", operatorId: "renew", name, scopes: [], documents: [], version: 1, archived: false, smartsheet: { rowId: 1 }, ...extra });
  await c.projects.insertMany([
    project("cab", "GA - The Phoenix at Lake Lanier - MC BuiltIn Cabinet", { request: { quoteReference: "816" } }),
    project("fee", "GA - The Phoenix at Lake Lanier -AL - (Design Fee - Carpet, Paint)"),
    project("main", "The Phoenix at Lake Lanier", { scopes: [{ code: "AL", quote: "689", approval: "Approved", revision: 1 }] }),
    project("harbor", "Harbor House"),
  ]);
  const get = (id) => c.projects.findOne({ _id: id });
  const names = async (id) => (await get(id)).documents.filter((doc) => !doc.historical).map((doc) => doc.name).sort();
  const review = async (id) => Object.fromEntries((await reviewFiles(await get(id), ROOT, await folderIndex())).files.map((file) => [file.name, file.state]));
  const decide = async (id, choice, items) => decideFiles(id, ROOT, await folderIndex(), items, choice, staff);
  const file = (path) => ({ path: `${ROOT}/${path}`, kind: "file" }), folder = (path) => ({ path: `${ROOT}/${path}`, kind: "folder" });

  await t.test("nothing arrives before approval, and a project alone in its folder is unaffected", async () => {
    await syncChangedFiles();
    for (const id of ["cab", "fee", "main"]) assert.deepEqual([await names(id), (await get(id)).filesSync.error], [[], ""], id);
    assert.deepEqual(await names("harbor"), ["Harbor Presentation.pdf"]);
    assert.equal((await reviewFiles(await get("harbor"), ROOT.replace("Phoenix at Lake Lanier", "Harbor House"), await folderIndex())).shared.length, 0);
    assert.deepEqual(await review("cab"), { "Quote 816.pdf": "waiting", "Quote 689.pdf": "elsewhere", "Floor Plan.pdf": "elsewhere", "AL MC FFE Presentation.pdf": "unsure" });
    assert.deepEqual([(await get("cab")).filesSync.waiting, (await get("fee")).filesSync.waiting, (await get("main")).filesSync.waiting], [1, 1, 1], "files that could be anyone's are not counted");
  });
  await t.test("an approved file arrives with the next check, in that project only, and settles it for the others", async () => {
    await decide("cab", "approved", [file("Quotes/Quote 816.pdf"), file("AL MC FFE Presentation.pdf")]);
    assert.equal((await review("fee"))["AL MC FFE Presentation.pdf"], "elsewhere");
    assert.deepEqual([(await get("cab")).filesSync.waiting, (await get("fee")).filesSync.waiting, (await get("main")).filesSync.waiting], [0, 1, 1]);
    await syncChangedFiles();
    assert.deepEqual(await names("cab"), ["AL MC FFE Presentation.pdf", "Quote 816.pdf"]);
    assert.deepEqual([await names("fee"), await names("main")], [[], []]);
    assert.deepEqual(visibleDocuments((await get("cab")).documents, false).map((doc) => doc.name), ["AL MC FFE Presentation.pdf"], "clients don't see the quote");
  });
  await t.test("an approved folder brings in files added later, and one file in it can still be rejected", async () => {
    await decide("fee", "approved", [folder("Carpet and Paint")]);
    await syncChangedFiles();
    assert.deepEqual(await names("fee"), ["Floor Plan.pdf"]);
    changes = [put("spec", "carpet", "Paint Schedule.pdf", pdf("spec")), put("draw", "carpet", "Drawing.pdf", pdf("draw"))];
    await decide("fee", "rejected", [file("Carpet and Paint/Drawing.pdf")]);
    await syncChangedFiles();
    assert.deepEqual(await names("fee"), ["Floor Plan.pdf", "Paint Schedule.pdf"]);
    assert.equal((await review("fee"))["Drawing.pdf"], "rejected");
  });
  await t.test("rejecting hides a copy already here, approving brings it back, and a folder decision replaces those inside it", async () => {
    await decide("fee", "rejected", [folder("Carpet and Paint")]);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false), []);
    assert.deepEqual([(await review("fee"))["Floor Plan.pdf"], (await review("fee"))["Paint Schedule.pdf"]], ["rejected", "rejected"]);
    await decide("fee", "approved", [folder("Carpet and Paint")]);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false).map((doc) => doc.name).sort(), ["Floor Plan.pdf", "Paint Schedule.pdf"]);
    assert.equal((await review("fee"))["Drawing.pdf"], "approved");
  });
  await t.test("bringing back a rejected folder or one file in it puts them back in the waiting list, and a copy already here comes back", async () => {
    const folders = async () => (await reviewFiles(await get("fee"), ROOT, await folderIndex())).folders.map((entry) => entry.name);
    const before = visibleDocuments((await get("fee")).documents, false).map((doc) => doc.name).sort();
    await decide("cab", "rejected", [folder("Carpet and Paint")]);
    assert.equal((await review("cab"))["Floor Plan.pdf"], "rejected");
    await decide("cab", "restore", [file("Carpet and Paint/Floor Plan.pdf")]);
    assert.deepEqual([(await review("cab"))["Floor Plan.pdf"], (await review("cab"))["Paint Schedule.pdf"]], ["elsewhere", "rejected"], "one file comes back, the rest stay rejected");
    await decide("cab", "restore", [folder("Carpet and Paint")]);
    assert.notEqual((await review("cab"))["Paint Schedule.pdf"], "rejected");
    assert.notEqual((await review("cab"))["Floor Plan.pdf"], "rejected");
    await decide("fee", "rejected", [folder("Carpet and Paint")]);
    assert.deepEqual(await folders(), []);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false), []);
    await decide("fee", "restore", [folder("Carpet and Paint")]);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false).map((doc) => doc.name).sort(), before);
    await decide("fee", "approved", [folder("Carpet and Paint")]);
    await decide("fee", "restore", [folder("Carpet and Paint")]);
    assert.deepEqual(await folders(), ["Carpet and Paint"], "bringing back never takes away an approval");
    await decide("fee", "ask", [folder("Carpet and Paint")]);
    assert.deepEqual(await folders(), []);
    assert.deepEqual(visibleDocuments((await get("fee")).documents, false).map((doc) => doc.name).sort(), before, "files already approved stay");
    await decide("fee", "approved", [folder("Carpet and Paint")]);
  });
  await t.test("a quote the client already has can't be rejected, and nothing is half-done", async () => {
    await c.projects.updateOne({ _id: "cab" }, { $set: { scopes: [{ code: "MC", quote: "816", approval: "Approved", revision: 1, documentId: (await get("cab")).documents.find((doc) => doc.category === "Quotes").id }] } });
    const before = await get("cab");
    await assert.rejects(decide("cab", "rejected", [file("AL MC FFE Presentation.pdf"), file("Quotes/Quote 816.pdf")]), /sent to the client as quote 816/);
    assert.deepEqual(await get("cab"), before);
    assert.equal((await review("cab"))["Quote 816.pdf"], "approved");
  });
  await t.test("a copy from before that looks like another project's waits, and is not updated", async () => {
    const [plan] = (await get("fee")).documents.filter((doc) => doc.name === "Floor Plan.pdf");
    await c.projects.updateOne({ _id: "main" }, { $set: { documents: [{ ...plan, id: "old-copy" }] } });
    assert.equal((await review("main"))["Floor Plan.pdf"], "misplaced");
    changes = [put("plan", "carpet", "Floor Plan.pdf", pdf("plan v2"))];
    await syncChangedFiles();
    assert.equal((await get("main")).documents.length, 1);
    assert.equal((await get("fee")).documents.filter((doc) => doc.name === "Floor Plan.pdf").length, 2, "the project it was approved for gets the new version");
  });
  await t.test("files of another project are taken out and brought back in one step, and what staff had hidden stays hidden", async () => {
    const [plan] = (await get("main")).documents, version = (extra) => ({ ...plan, revision: 1, ...extra });
    await c.projects.updateOne({ _id: "main" }, { $set: { documents: [version({ id: "seen", sourceKey: "a" }), version({ id: "seen-old", sourceKey: "a", historical: true }),
      version({ id: "unseen", sourceKey: "b", hidden: true, name: "Paint Schedule.pdf", url: plan.url.replace("Floor%20Plan", "Paint%20Schedule") })] } });
    const before = (await get("main")).documents, both = [file("Carpet and Paint/Floor Plan.pdf"), file("Carpet and Paint/Paint Schedule.pdf")];
    await decide("main", "rejected", both);
    assert.deepEqual(visibleDocuments((await get("main")).documents, false), []);
    assert.ok((await get("main")).documents.every((doc) => doc.removed), "earlier versions go too");
    assert.equal((await review("main"))["Floor Plan.pdf"], "rejected");
    await decide("main", "restore", both);
    assert.deepEqual((await get("main")).documents, before);
    await decide("main", "approved", both);
    assert.equal((await review("main"))["Floor Plan.pdf"], "approved", "kept, and not asked about again");
  });
  await t.test("another client's project can never use the folder", async () => {
    const stranger = project("stranger", "The Phoenix at Lake Lanier", { companyId: "other", operatorId: "other" });
    const url = (await get("cab")).filesFolder;
    await assert.rejects(checkedProjectFolder(stranger, url), /must match this project and its owner/);
    // Even if the owner's name were similar enough to match the folder.
    await c.organizations.insertOne({ _id: "twin", name: "Renew REIT Partners", type: "company", active: true });
    await assert.rejects(checkedProjectFolder({ ...stranger, companyId: "twin" }, url), /another organization's project/);
    await c.projects.insertOne({ ...stranger, companyId: "twin" });
    const { shared } = await reviewFiles(await get("cab"), ROOT, await folderIndex());
    assert.deepEqual(shared.map((other) => other.id).sort(), ["fee", "main"]);
  });
});
