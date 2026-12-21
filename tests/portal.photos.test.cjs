// Before and after photos: what clients see, how spaces are saved, and how photos are converted.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const sharp = require("sharp");
const root = path.resolve(__dirname, "..");
for (const extension of [".ts", ".tsx"]) require.extensions[extension] = (module, filename) => {
  const nativeRequire = Module.createRequire(filename);
  module.require = (id) => nativeRequire(id.startsWith("@/") ? path.join(root, id.slice(2)) : id);
  module._compile(ts.transpileModule(fs.readFileSync(filename, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
};
require.extensions[".css"] = () => {};
const { saveSpace, removeSpace, visibleSpaces, visiblePhoto } = require("../lib/portal/spaces.ts");
const { visibleEvents } = require("../lib/portal/visibility.ts");
const { convertPhoto } = require("../lib/portal/photo-files.ts");
const { isUploadPath } = require("../lib/portal/file-store.ts");
const { browsePhotos } = require("../lib/sharepoint/client.ts");
const { SOURCE_ROOT } = require("../lib/sharepoint/files.ts");

const photo = (id) => ({ id, storageId: `blob:${id}`, thumbId: `blob:${id}-small`, width: 4, height: 3, name: `${id}.heic`, source: "upload", addedAt: "2026-12-21" });
const made = { id: "s1", at: "2026-12-21" };

test("clients see a space only once it has both photos, and never its file names or storage", () => {
  const half = saveSpace([], { name: "Dining Room", before: photo("a") }, made).spaces;
  assert.deepEqual(visibleSpaces(half, false), []);
  assert.equal(visiblePhoto(half, "a", false), undefined);
  assert.equal(visiblePhoto(half, "a", true).id, "a");
  assert.equal(visibleSpaces(half, true).length, 1);
  const full = saveSpace(half, { id: "s1", version: 1, name: "Dining Room", before: photo("a"), after: photo("b") }, made).spaces;
  assert.deepEqual(visibleSpaces(full, false), [{ id: "s1", name: "Dining Room", version: 2, before: { id: "a", width: 4, height: 3 }, after: { id: "b", width: 4, height: 3 } }]);
  assert.equal(visiblePhoto(full, "a", false).id, "a");
  assert.doesNotMatch(JSON.stringify(visibleSpaces(full, true)), /blob:/);
  assert.deepEqual(visibleSpaces(undefined, false), []);
  assert.deepEqual(visibleEvents([{ action: "space-saved", note: "Added the space Dining Room" }], [], false), []);
});

test("mix-ups are refused: repeated names, the same picture twice, and saving over someone's change", () => {
  const { spaces } = saveSpace([], { name: "Courtyard", before: photo("a"), after: photo("b") }, made);
  assert.throws(() => saveSpace(spaces, { name: "courtyard " }, { id: "s2", at: "" }), /already has a space/);
  assert.throws(() => saveSpace(spaces, { name: "Lobby", before: photo("c"), after: photo("c") }, { id: "s2", at: "" }), /same picture/);
  assert.throws(() => saveSpace(spaces, { name: "  " }, made), /Space name/);
  const renamed = saveSpace(spaces, { id: "s1", version: 1, name: "Garden", before: photo("b"), after: photo("a") }, made).spaces;
  assert.equal(renamed[0].before.id, "b");
  assert.throws(() => saveSpace(renamed, { id: "s1", version: 1, name: "Patio" }, made), /just changed/);
  assert.throws(() => removeSpace(renamed, "s1", 1), /just changed/);
  assert.deepEqual(removeSpace(renamed, "s1", 2).spaces, []);
});

test("photos are compressed, turned upright, and lose their location details", async () => {
  const large = await sharp({ create: { width: 4000, height: 3000, channels: 3, background: "#a33" } })
    .withExif({ IFD0: { Make: "Phone" }, IFD3: { GPSLatitude: "33/1 0/1 0/1" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
  assert.ok((await sharp(large).metadata()).exif);
  const converted = await convertPhoto(large);
  assert.deepEqual([converted.width, converted.height], [1800, 2400]);
  const full = await sharp(converted.full).metadata(), thumb = await sharp(converted.thumb).metadata();
  assert.equal(full.format, "webp");
  assert.equal(full.exif, undefined);
  assert.deepEqual([thumb.width, thumb.height], [540, 720]);
});

test("iPhone HEIC and the other common formats convert; anything else says what to do", async () => {
  const heic = await convertPhoto(fs.readFileSync(path.join(__dirname, "fixtures/photo.heic")));
  assert.deepEqual([heic.width, heic.height], [400, 300]);
  const { data } = await sharp(heic.full).extract({ left: 380, top: 280, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
  assert.ok(data[0] > 140 && data[1] < 80 && data[2] < 80, `colours survive: ${[...data]}`);
  const base = sharp({ create: { width: 40, height: 30, channels: 4, background: "#a338" } });
  for (const format of ["png", "webp", "gif", "tiff", "avif"])
    assert.equal((await convertPhoto(await base.clone().toFormat(format).toBuffer())).width, 40, format);
  for (const bad of ["not a photo", '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'])
    await assert.rejects(convertPhoto(Buffer.from(bad)), /could not be read/);
});

test("only the upload area can be read back as an upload", () => {
  assert.ok(isUploadPath("portal-photo-uploads/0b0f9d3e-1111-4222-8333-444455556666"));
  for (const bad of ["portal-files/abc.pdf", "portal-photo-uploads/../portal-files/abc", "portal-photo-uploads/x"]) assert.ok(!isUploadPath(bad));
});

test("the picker opens the project's own before or after folder and lists only photos", async (t) => {
  Object.assign(process.env, { SHAREPOINT_TENANT_ID: "tenant", SHAREPOINT_CLIENT_ID: "id", SHAREPOINT_CLIENT_SECRET: "secret" });
  const folder = (name) => ({ id: name, name, folder: {} }), file = (name) => ({ id: name, name, file: {}, thumbnails: [{ medium: { url: `https://thumbs.example/${name}` } }] });
  const project = `${SOURCE_ROOT}/ReNew/Pearl`;
  const tree = {
    [project]: [folder("Quotes"), folder("Photos"), file("Presentation.pdf")],
    [`${project}/Photos`]: [folder("Before"), folder("After install"), file("Site map.png")],
    [`${project}/Photos/Before`]: [file("IMG_10.HEIC"), file("IMG_9.jpg"), file("notes.docx")],
    [`${project}/Photos/After install`]: [file("Lobby.jpg")],
  };
  t.mock.method(globalThis, "fetch", async (input) => {
    const url = new URL(String(input));
    if (url.hostname === "login.microsoftonline.com") return Response.json({ access_token: "t" });
    const match = /\/root:\/(.+):\/children$/.exec(url.pathname);
    if (match) return Response.json({ value: tree[`/sites/SBDFiles/Shared Documents/${decodeURIComponent(match[1])}`] });
    return Response.json({ id: "drive" });
  });
  const before = await browsePhotos(project, null, "before");
  assert.equal(before.path, `${project}/Photos/Before`);
  assert.deepEqual(before.photos.map((item) => item.name), ["IMG_9.jpg", "IMG_10.HEIC"]);
  assert.equal(before.photos[0].thumbnail, "https://thumbs.example/IMG_9.jpg");
  assert.equal((await browsePhotos(project, null, "after")).path, `${project}/Photos/After install`);
  const chosen = await browsePhotos(project, project, "after");
  assert.equal(chosen.path, project);
  assert.deepEqual(chosen.folders.map((item) => item.name), ["Photos", "Quotes"]);
});

test("staff can add and edit spaces; clients only look", () => {
  const React = require("react"), { renderToStaticMarkup } = require("react-dom/server");
  const PhotoSpaces = require("../components/portal/PhotoSpaces.tsx").default;
  const { spaces } = saveSpace([], { name: "Lobby", before: photo("a") }, made);
  const render = (staff, list) => renderToStaticMarkup(React.createElement(PhotoSpaces, { staff, onChanged: async () => {}, project: { _id: "p", spaces: visibleSpaces(list, staff), documents: [] } }));
  assert.match(render(true, spaces), /Add a space.*Not visible to client: needs after photo.*Edit/s);
  const done = saveSpace(spaces, { id: "s1", version: 1, name: "Lobby", before: photo("a"), after: photo("b") }, made).spaces;
  assert.match(render(false, done), /Lobby.*Before.*After/s);
  assert.doesNotMatch(render(false, done), /Add a space|Edit|Visible to client/);
});
