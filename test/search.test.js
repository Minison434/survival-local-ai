const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexWriter, ArchiveIndex } = require('../src/store');
const { Zim } = require('../src/zim');
const { search, tokens, bm25, overlap } = require('../src/search');
const { makeZim } = require('./helpers/makezim');

const DIMS = 8;
const vec = (i) => Array.from({ length: DIMS }, (_, j) => (j === i % DIMS ? 1 : 0.02));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sla-'));
const fakeEmbed = (v) => async (texts) => texts.map(() => v);
const failingEmbed = async () => { throw new Error('Ollama is off'); };
const html = (title, body) => `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`;

let counter = 0;
/** An index of [items] {url, title, heading, text, kind, page, v} where v is the vector number, or vec gives the vector itself. */
function indexOf(items) {
  counter += 1;
  const dir = path.join(tmp(), `idx-${counter}`);
  const w = new IndexWriter(dir, { dims: DIMS, model: 'm', zim: 'x.zim', title: `Library ${counter}` });
  w.add(items.map(({ v, vec: _own, ...it }) => ({ kind: 'html', heading: '', title: it.url, ...it })), items.map((it) => it.vec || vec(it.v)));
  w.checkpoint(items.length, true);
  w.close();
  return new ArchiveIndex(dir);
}

function zimOf(entries) {
  const file = path.join(tmp(), 'lib.zim');
  makeZim(file, { entries, listing: 'v0' });
  return new Zim(file);
}

const COMMON = { topK: 8, extractPdf: undefined };

test('index only: the best vector first, scores falling, topK respected', async () => {
  const ix = indexOf([
    { url: 'boil', title: 'Boiling water', text: 'Boil water for one minute (three at altitude).', v: 0 },
    { url: 'solar', title: 'Solar disinfection', text: 'Leave clear bottles in sun for six hours.', v: 1 },
    { url: 'other', title: 'Other', text: 'Another page about drinking water safety.', v: 2 },
  ]);
  const r = await search({ ...COMMON, question: 'water', queries: [], titles: [], indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.deepStrictEqual(r.warnings, []);
  assert.strictEqual(r.hits[0].url, 'boil');
  assert.strictEqual(r.hits[0].archive, ix.name);
  assert.strictEqual(r.hits[0].archiveTitle, ix.meta.title);
  assert.strictEqual(r.hits[0].ns, 'C');
  assert.deepStrictEqual(r.hits.map((h) => h.url), ['boil']); // the others point elsewhere: below the floor
  for (let i = 1; i < r.hits.length; i += 1) assert.ok(r.hits[i - 1].score >= r.hits[i].score);
  const small = await search({ ...COMMON, topK: 1, question: 'water', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(small.hits.length, 1);
});

test('no more than 2 chunks from one page while other pages have something', async () => {
  const same = Array.from({ length: 5 }, (_, i) => ({ url: 'same', title: 'Same', text: `Chunk number ${i} about the same page content.`, v: 0 }));
  const others = ['a', 'b'].map((url) => ({ url, title: url.toUpperCase(), text: `Another page ${url} with its own content.`, v: 0 }));
  const run = (chunks, topK) => search({ ...COMMON, topK, question: 'page', indexes: [indexOf(chunks)], unindexed: [], embed: fakeEmbed(vec(0)) });
  const full = await run([...same, ...others], 4);
  assert.strictEqual(full.hits.filter((h) => h.url === 'same').length, 2);
  assert.strictEqual(full.hits.length, 4);
  // free places go to more chunks of the same page
  const free = await run(same, 4);
  assert.strictEqual(free.hits.length, 4);
  assert.strictEqual(new Set(free.hits.map((h) => h.text)).size, 4);
});

const PAGES = [
  { ns: 'C', url: 'Acetylene', title: 'Acetylene', mime: 'text/html', content: html('Acetylene', 'Acetylene is a gas used for welding and cutting metal. Acetylene burns very hot.') },
  { ns: 'C', url: 'Charcoal', title: 'Charcoal', mime: 'text/html', content: html('Charcoal', 'Charcoal filters remove taste from drinking water and absorb many chemicals.') },
];

test('an archive without an index gives sources from its pages (names from titles)', async () => {
  const z = zimOf(PAGES);
  const r = await search({ ...COMMON, question: 'acetylene uses', titles: ['Acetylene'], queries: [], indexes: [], unindexed: [{ archive: 'lib', title: 'Test Library' }], zimFor: () => z, embed: fakeEmbed([1, 0, 0]) });
  assert.ok(r.hits.length >= 1);
  assert.strictEqual(r.hits[0].archive, 'lib');
  assert.strictEqual(r.hits[0].archiveTitle, 'Test Library');
  assert.strictEqual(r.hits[0].title, 'Acetylene');
  assert.strictEqual(r.hits[0].ns, 'C');
  assert.strictEqual(r.hits[0].url, 'Acetylene');
  assert.deepStrictEqual(r.warnings, []);
  z.close();
});

test('BM25 decides among pages without a vector ranking', async () => {
  const z = zimOf(PAGES);
  const r = await search({ ...COMMON, question: 'acetylene welding', titles: ['Acetylene', 'Charcoal'], indexes: [], unindexed: [{ archive: 'lib', title: 'T' }], zimFor: () => z, embed: fakeEmbed([0, 1, 0]) });
  assert.ok(r.hits.length >= 1);
  assert.strictEqual(r.hits[0].title, 'Acetylene');
  assert.ok(r.hits.every((h) => h.title === 'Acetylene'));
  z.close();
});

test('embed fails with titles: BM25 only, warning no-embeddings', async () => {
  const z = zimOf(PAGES);
  const r = await search({ ...COMMON, question: 'acetylene welding', titles: ['Acetylene'], indexes: [], unindexed: [{ archive: 'lib', title: 'T' }], zimFor: () => z, embed: failingEmbed });
  assert.strictEqual(r.hits[0].title, 'Acetylene');
  assert.deepStrictEqual(r.warnings, ['no-embeddings']);
  z.close();
});

test('embed fails without titles: the question itself names the page', async () => {
  const z = zimOf(PAGES);
  const r = await search({ ...COMMON, question: 'Acetylene', titles: [], queries: [], indexes: [], unindexed: [{ archive: 'lib', title: 'T' }], zimFor: () => z, embed: failingEmbed });
  assert.strictEqual(r.hits[0].title, 'Acetylene');
  assert.deepStrictEqual(r.warnings, ['no-embeddings']);
  z.close();
});

test('embed fails and nothing can stand in for it: the error is thrown', async () => {
  const ix = indexOf([{ url: 'boil', title: 'Boil', text: 'Boil water for one minute.', v: 0 }]);
  await assert.rejects(search({ ...COMMON, question: 'water', indexes: [ix], unindexed: [], embed: failingEmbed }), /Ollama is off/);
  const z = zimOf(PAGES);
  const none = await search({ ...COMMON, question: 'nothing matches here', indexes: [], unindexed: [{ archive: 'lib', title: 'T' }], zimFor: () => z, embed: failingEmbed });
  assert.deepStrictEqual(none, { hits: [], warnings: [] }); // no page, nothing to embed, so no error
  z.close();
});

test('an archive that cannot be opened is a warning, the others still answer', async () => {
  const ix = indexOf([{ url: 'boil', title: 'Boil', text: 'Boil water for one minute.', v: 0 }]);
  const r = await search({ ...COMMON, question: 'water', indexes: [ix], unindexed: [{ archive: 'broken', title: 'B' }], zimFor: () => { throw new Error('not a ZIM file'); }, embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits[0].url, 'boil');
  assert.deepStrictEqual(r.warnings, ['archive-error:broken']);
});

test('one broken page does not drop the other pages of the archive; one warning per archive', async () => {
  // the broken PDFs come first in the page order (exact name), the HTML page after them
  const z = zimOf([
    { ns: 'C', url: 'Acetylene', title: 'Acetylene', mime: 'application/pdf', content: '%PDF-1.4 broken' },
    { ns: 'C', url: 'Acetylene_sheet', title: 'Acetylene sheet', mime: 'application/pdf', content: '%PDF-1.4 broken too' },
    { ns: 'C', url: 'Acetylene_gas', title: 'Acetylene gas', mime: 'text/html', content: html('Acetylene gas', 'Acetylene is a gas used for welding and cutting metal.') },
  ]);
  let pdfCalls = 0;
  const extractPdf = async () => { pdfCalls += 1; throw new Error('broken PDF'); };
  const r = await search({ ...COMMON, question: 'acetylene uses', titles: ['Acetylene'], queries: [], indexes: [], unindexed: [{ archive: 'lib', title: 'Test Library' }], zimFor: () => z, embed: fakeEmbed([1, 0, 0]), extractPdf });
  assert.ok(pdfCalls >= 1, 'the PDF pages were tried');
  assert.ok(r.hits.some((h) => h.url === 'Acetylene_gas' && /welding/.test(h.text)), 'the HTML page after the broken ones still gives its chunks');
  assert.deepStrictEqual(r.warnings, ['archive-error:lib']);
  z.close();
});

test('nothing to search: empty result, no embedding call', async () => {
  let calls = 0;
  const r = await search({ question: 'x', indexes: [], unindexed: [], embed: async () => { calls += 1; return []; } });
  assert.deepStrictEqual(r, { hits: [], warnings: [] });
  assert.strictEqual(calls, 0);
});

test('a cancelled search throws', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const ix = indexOf([{ url: 'boil', title: 'Boil', text: 'Boil water for one minute.', v: 0 }]);
  await assert.rejects(search({ question: 'x', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)), signal: ctrl.signal }), /Cancelled/);
});

test('neighbours: a list cut across chunks is glued back (overlap removed)', async () => {
  const ix = indexOf([
    { url: 'tools', title: 'Tools', text: 'Do this:\n- wash the tool\n- dry it', v: 0 },
    { url: 'tools', title: 'Tools', text: '- dry it\n- store it in a dry place.', v: 1 },
  ]);
  const r = await search({ ...COMMON, question: 'tool', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits.length, 1);
  assert.strictEqual(r.hits[0].text, 'Do this:\n- wash the tool\n- dry it\n- store it in a dry place.');
});

test('neighbours: a list cut without overlap is glued with a blank line', async () => {
  const ix = indexOf([
    { url: 'steps', title: 'Steps', text: 'Steps:\n- one', v: 0 },
    { url: 'steps', title: 'Steps', text: '- two is here and more words.', v: 1 },
  ]);
  const r = await search({ ...COMMON, question: 'steps', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits[0].text, 'Steps:\n- one\n\n- two is here and more words.');
});

test('neighbours: no list on the other side, nothing is glued', async () => {
  const ix = indexOf([
    { url: 'steps', title: 'Steps', text: 'Steps:\n- one', v: 0 },
    { url: 'steps', title: 'Steps', text: 'Plain sentence without any list at all here.', v: 1 },
  ]);
  const r = await search({ ...COMMON, question: 'steps', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits[0].text, 'Steps:\n- one');
});

test('neighbours: a list start is glued to the line before it (colon or list item)', async () => {
  const ix = indexOf([
    { url: 'tools', title: 'Tools', text: 'Tools needed:', v: 1 },
    { url: 'tools', title: 'Tools', text: '- hammer and nails are needed for this job.', v: 0 },
  ]);
  const r = await search({ ...COMMON, question: 'hammer', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits[0].text, 'Tools needed:\n\n- hammer and nails are needed for this job.');
});

test('neighbours: a neighbour that is itself a hit is not glued again', async () => {
  const ix = indexOf([
    { url: 'steps', title: 'Steps', text: 'Steps:\n- one', v: 0 },
    { url: 'steps', title: 'Steps', text: '- two is here and more words.', v: 0 },
  ]);
  const r = await search({ ...COMMON, question: 'steps', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits.length, 2);
  assert.deepStrictEqual(r.hits.map((h) => h.text).sort(), ['- two is here and more words.', 'Steps:\n- one']);
});

test('neighbours: a glued text over 2600 characters is not glued', async () => {
  const ix = indexOf([
    { url: 'steps', title: 'Steps', text: 'Steps:\n- one', v: 0 },
    { url: 'steps', title: 'Steps', text: `- two ${'x'.repeat(2600)}`, v: 1 },
  ]);
  const r = await search({ ...COMMON, question: 'steps', indexes: [ix], unindexed: [], embed: fakeEmbed(vec(0)) });
  assert.strictEqual(r.hits[0].text, 'Steps:\n- one');
});

test('a partial index: a page outside the index is found, an indexed page is not doubled', async () => {
  const z = zimOf(PAGES);
  const pre = await search({ ...COMMON, question: 'acetylene', titles: ['Acetylene'], indexes: [], unindexed: [{ archive: 'lib', title: 'T' }], zimFor: () => z, embed: fakeEmbed([1, 0, 0]) });
  const acet = pre.hits.find((h) => h.url === 'Acetylene');
  assert.ok(acet);
  const ix = indexOf([{ url: 'Acetylene', title: 'Acetylene', text: acet.text, v: 0 }]);
  const r = await search({ ...COMMON, question: 'acetylene charcoal', titles: ['Acetylene', 'Charcoal'], indexes: [ix], unindexed: [{ archive: ix.name, title: 'T' }], zimFor: () => z, embed: fakeEmbed(vec(0)) });
  assert.ok(r.hits.some((h) => h.url === 'Charcoal'), 'the page outside the index is found');
  assert.strictEqual(r.hits.filter((h) => h.url === 'Acetylene' && h.text === acet.text).length, 1, 'the indexed page appears once');
  assert.strictEqual(r.hits.find((h) => h.url === 'Acetylene').archive, ix.name);
  assert.deepStrictEqual(r.warnings, []);
  z.close();
});

test('an indexed chunk with the query words beats an indexed chunk with a slightly better vector', async () => {
  const q = [1, 0, 0, 0, 0, 0, 0, 0];
  const ix = indexOf([
    { url: 'a', title: 'Alpha', text: 'Charcoal filters remove taste from water.', vec: [0.8, 0.6, 0, 0, 0, 0, 0, 0] },
    { url: 'b', title: 'Beta', text: 'Unrelated text about nothing in particular.', vec: [1, 0, 0, 0, 0, 0, 0, 0] },
  ]);
  const r = await search({ ...COMMON, question: 'charcoal filters', indexes: [ix], unindexed: [], embed: fakeEmbed(q) });
  assert.deepStrictEqual(r.hits.map((h) => h.url), ['a', 'b']);
  assert.deepStrictEqual(r.warnings, []);
});

test('helpers: terms (stop words, plural s), bm25 order, overlap length', () => {
  assert.deepStrictEqual(tokens('Waters and filters, 5 litres'), ['water', 'filter', '5', 'litre']);
  const docs = [{ tf: new Map([['fire', 2]]), len: 4 }, { tf: new Map([['water', 1]]), len: 4 }];
  const s = bm25(docs, new Set(['fire']));
  assert.ok(s[0] > 0 && s[1] === 0);
  assert.strictEqual(overlap('abc- dry it', '- dry it\nx'), 8);
  assert.strictEqual(overlap('abc', 'xyz'), 0);
});

test('no page has the whole name: words of the English queries find it', async () => {
  const z = zimOf([{ ns: 'C', url: 'Charcoal', title: 'Charcoal', mime: 'text/html', content: html('Charcoal', 'Charcoal filters remove taste from drinking water and absorb many chemicals.') }]);
  const r = await search({ ...COMMON, question: 'чем очистить воду', titles: ['Filtering of drinks'], queries: ['charcoal water cleaning'], indexes: [], unindexed: [{ archive: 'lib', title: 'Test Library' }], zimFor: () => z, embed: fakeEmbed([1, 0, 0]) });
  assert.strictEqual(r.hits[0].title, 'Charcoal');
  z.close();
});
