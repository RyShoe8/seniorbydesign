const test = require('node:test');
const assert = require('node:assert/strict');
const ts = require('typescript');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const root = path.resolve(__dirname, '..');
for (const ext of ['.ts', '.tsx']) require.extensions[ext] = (module, filename) => {
 const native = Module.createRequire(filename);
 module.require = id => native(id.startsWith('@/') ? path.join(root, id.slice(2)) : id);
 module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText, filename);
};
test('promoted navigation uses public paths and preserves private, external and query links', () => {
 const { previewHref } = require('../components/v2/PreviewLink.tsx');
 for (const value of ['/', '/services', '/portfolio?category=one#photos', '/api/contact', '/portal', '/admin/design-guide', '/account/login', '//example.com/v2', 'https://example.com/v2', 'mailto:info@example.com', '#main-content']) assert.equal(previewHref(value), value);
 assert.equal(previewHref('/v2'), '/');
 assert.equal(previewHref('/v2?campaign=one#main'), '/?campaign=one#main');
 assert.equal(previewHref('/v2/services'), '/services');
 assert.equal(previewHref('/v2/portfolio?x=1#photos'), '/portfolio?x=1#photos');
});
test('public SEO is indexable and canonical URLs have no preview prefix', () => {
 const { generateSEOMetadata } = require('../components/v2/SEO.tsx');
 const metadata = generateSEOMetadata({ title: 'Services', description: 'Design', url: '/services' });
 assert.equal(metadata.robots.index, true);
 assert.equal(metadata.robots.googleBot.index, true);
 assert.equal(new URL(metadata.alternates.canonical).pathname, '/services');
});
test('old v2 bookmarks redirect to public URLs without rewriting portal routes', async () => {
 const config = require('../next.config.js');
 const redirects = await config.redirects();
 assert.ok(redirects.some(rule => rule.source === '/v2' && rule.destination === '/' && rule.permanent));
 assert.ok(redirects.some(rule => rule.source === '/v2/:path*' && rule.destination === '/:path*' && rule.permanent));
 assert.equal(config.rewrites, undefined);
 const headers = await config.headers();
 assert.ok(!headers.some(rule => ['/', '/services', '/:path*'].includes(rule.source) && rule.headers.some(header => header.key === 'X-Robots-Tag')));
});
