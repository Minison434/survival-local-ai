const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { createArchives, kbUrl, parseKbUrl } = require('../src/main/archives');

const ZIM_DIR = process.env.SLA_TEST_ZIM_DIR || path.join(__dirname, '..', 'kb', 'zim');
const have = fs.existsSync(ZIM_DIR) && fs.readdirSync(ZIM_DIR).some((f) => f.startsWith('wikiciv'));
const skip = !have && 'wikiciv archive not downloaded';

test('kb addresses round trip, even with odd characters, and bad ones are refused', () => {
  const u = kbUrl('wikiciv_en_all', 'C', 'a b/ü?x#y.webp');
  assert.deepStrictEqual(parseKbUrl(u), { archive: 'wikiciv_en_all', ns: 'C', url: 'a b/ü?x#y.webp' });
  assert.strictEqual(parseKbUrl('http://a/x/C/y'), null);
  assert.strictEqual(parseKbUrl('kb://evil/x/C/y'), null);
  assert.strictEqual(parseKbUrl('kb://a/onlyarchive'), null);
  assert.strictEqual(parseKbUrl('kb://a/x/CC/y'), null);
  assert.strictEqual(parseKbUrl('not a url'), null);
});

test('list shows installed archives and their index state', { skip }, () => {
  const a = createArchives({ zimDir: ZIM_DIR, indexDir: path.join(__dirname, '..', 'kb', 'index-none') });
  const l = a.list();
  const w = l.find((x) => x.archive.startsWith('wikiciv'));
  assert.ok(w && w.sizeMb >= 1 && w.indexed === false && w.chunks === 0);
  a.close();
});

test('article: safe html with pictures from the archive only', { skip }, () => {
  const a = createArchives({ zimDir: ZIM_DIR, indexDir: ZIM_DIR });
  const arch = a.list().find((x) => x.archive.startsWith('wikiciv')).archive;
  const { Zim } = require('../src/zim');
  const z = new Zim(path.join(ZIM_DIR, fs.readdirSync(ZIM_DIR).find((f) => f.startsWith('wikiciv'))));
  const first = z.articles().next().value;
  z.close();
  const art = a.article(arch, first.url);
  assert.strictEqual(art.kind, 'html');
  assert.ok(art.title.length > 0);
  assert.ok(!/<script|onerror|javascript:/i.test(art.html));
  assert.match(art.html, /<img src="kb:\/\/a\//);
  const pics = a.pictures(arch, first.url);
  assert.ok(pics.length >= 1 && pics.every((p) => p.startsWith('kb://a/')));
  const parsed = parseKbUrl(pics[0]);
  const res = a.resource(parsed.archive, parsed.ns, parsed.url);
  assert.match(res.mime, /^image\//);
  assert.ok(res.data.length > 100);
  assert.strictEqual(a.article(arch, 'no/such/page'), null);
  assert.strictEqual(a.article('missing_archive', 'x'), null);
  a.close();
});

test('only pictures and pdfs are served, never pages or scripts', { skip }, () => {
  const a = createArchives({ zimDir: ZIM_DIR, indexDir: ZIM_DIR });
  const arch = a.list().find((x) => x.archive.startsWith('wikiciv')).archive;
  const { Zim } = require('../src/zim');
  const z = new Zim(path.join(ZIM_DIR, fs.readdirSync(ZIM_DIR).find((f) => f.startsWith('wikiciv'))));
  const first = z.articles().next().value;
  z.close();
  assert.strictEqual(a.resource(arch, 'C', first.url), null); // an html page is not a resource
  a.close();
});
