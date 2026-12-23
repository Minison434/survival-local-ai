const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Zim } = require('../src/zim');
const { findPages, pageChunks, variants } = require('../src/titles');
const { makeZim } = require('./helpers/makezim');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sla-'));
const html = (title, body) => `<html><head><title>${title}</title></head><body><h1>${title}</h1><p>${body}</p></body></html>`;
const LONG = 'Activated charcoal is made by heating wood or coconut shells without much air, so it has a very large surface for adsorption. It is used in water filters and in first aid.';

const ENTRIES = [
  { ns: 'M', url: 'Title', mime: 'text/plain', content: 'Test Library' },
  { ns: 'C', url: 'Acetylene', title: 'Acetylene', mime: 'text/html', content: html('Acetylene', LONG) },
  { ns: 'C', url: 'Charcoal', title: 'Charcoal', mime: 'text/html', content: html('Charcoal', LONG) },
  { ns: 'C', url: 'Coal_charcoal', redirect: 'Charcoal' },
  { ns: 'C', url: 'Activated charcoal', title: 'Activated charcoal', mime: 'text/html', content: html('Activated charcoal', LONG) },
  { ns: 'C', url: 'pic.png', title: 'pic.png', mime: 'image/png', content: 'PNG' },
  { ns: 'A', url: 'Abacus', title: 'Abacus', mime: 'text/html', content: html('Abacus', LONG) },
];

function zimWith(listing) {
  const file = path.join(tmp(), 'lib.zim');
  makeZim(file, { entries: ENTRIES, listing });
  return new Zim(file);
}

for (const listing of ['header', 'v0', 'v1']) {
  test(`title list (${listing}): sorted, prefix search, meta`, () => {
    const z = zimWith(listing);
    try {
      assert.strictEqual(z.meta('Title'), 'Test Library');
      assert.strictEqual(z.meta('Nothing'), '');
      const list = z.titleList();
      assert.ok(list && list.count > 0);
      const titles = [];
      for (let i = 0; i < list.count; i += 1) titles.push(z.entry(list.at(i)).title);
      const keys = [];
      for (let i = 0; i < list.count; i += 1) { const e = z.entry(list.at(i)); keys.push(e.ns + e.title); }
      assert.deepStrictEqual(keys, [...keys].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
      const act = z.findTitle('C', 'Activ');
      assert.deepStrictEqual(act.map((e) => e.title), ['Activated charcoal']);
      assert.deepStrictEqual(z.findTitle('C', 'zzz'), []);
      assert.deepStrictEqual(z.findTitle('C', 'Char', 1).length, 1);
      if (listing === 'v1') {
        // v1 lists only the content namespace
        assert.deepStrictEqual(z.findTitle('A', 'Ab'), []);
        assert.ok(list.count < ENTRIES.length);
      } else {
        assert.deepStrictEqual(z.findTitle('A', 'Ab').map((e) => e.title), ['Abacus']);
        assert.strictEqual(list.count, z.entryCount);
      }
    } finally {
      z.close();
    }
  });
}

test('header title list is used when there is no listing entry', () => {
  const z = zimWith('header');
  try {
    assert.strictEqual(z.find('X', 'listing/titleOrdered/v0'), null);
    assert.strictEqual(z.titleList().count, z.entryCount);
  } finally {
    z.close();
  }
});

test('findPages: exact, spelling variants, redirects, prefixes, nothing', () => {
  const z = zimWith('v0');
  try {
    assert.deepStrictEqual(findPages(z, ['acetylene']).map((e) => e.url), ['Acetylene']);
    assert.deepStrictEqual(findPages(z, ['ACETYLENE']).map((e) => e.url), ['Acetylene']);
    assert.deepStrictEqual(findPages(z, ['Coal_charcoal']).map((e) => e.url), ['Charcoal']);
    assert.deepStrictEqual(findPages(z, ['activated']).map((e) => e.title), ['Activated charcoal']);
    assert.deepStrictEqual(findPages(z, ['Abacus']).map((e) => e.ns), ['A']);
    assert.deepStrictEqual(findPages(z, ['zzzz unknown']), []);
    assert.deepStrictEqual(findPages(z, ['pic.png']), []); // images are not pages
    const many = findPages(z, ['Acetylene', 'Charcoal', 'Activated charcoal', 'Abacus'], { maxPages: 2 });
    assert.strictEqual(many.length, 2);
    const dup = findPages(z, ['Charcoal', 'Coal_charcoal']);
    assert.strictEqual(dup.filter((e) => e.url === 'Charcoal').length, 1);
  } finally {
    z.close();
  }
});

test('variants: first letter, sentence and title case, lower, upper only when short', () => {
  assert.deepStrictEqual(variants('acetylene'), ['acetylene', 'Acetylene']);
  assert.ok(variants('activated charcoal').includes('Activated Charcoal'));
  assert.ok(variants('gas').includes('GAS'));
  assert.ok(!variants('activated charcoal').includes('ACTIVATED CHARCOAL'));
  assert.deepStrictEqual(variants('   '), []);
});

test('pageChunks: html is cut into chunks with the page title; pdf through extractPdf; other types give nothing', async () => {
  const z = zimWith('v0');
  try {
    const page = findPages(z, ['Acetylene'])[0];
    const chunks = await pageChunks(z, page, { archive: 'lib', archiveTitle: 'Test Library' });
    assert.ok(chunks.length >= 1);
    assert.strictEqual(chunks[0].kind, 'html');
    assert.strictEqual(chunks[0].title, 'Acetylene');
    assert.strictEqual(chunks[0].archive, 'lib');
    assert.strictEqual(chunks[0].archiveTitle, 'Test Library');
    assert.deepStrictEqual(chunks.map((c) => c.seq), chunks.map((_, i) => i));
    assert.ok(chunks.every((c) => c.text.length > 0));
    assert.deepStrictEqual(await pageChunks(z, z.find('C', 'Acetylene'), { archive: 'lib' }).then((c) => c.length), chunks.length);
    const image = z.find('C', 'pic.png');
    assert.deepStrictEqual(await pageChunks(z, image, { archive: 'lib' }), []);
  } finally {
    z.close();
  }
});

test('pageChunks: pdf pages come through extractPdf; no extractor means no chunks', async () => {
  const file = path.join(tmp(), 'pdf.zim');
  makeZim(file, { entries: [{ ns: 'C', url: 'guide.pdf', title: 'Guide', mime: 'application/pdf', content: '%PDF-1.4 fake' }] });
  const z = new Zim(file);
  try {
    const e = z.find('C', 'guide.pdf');
    assert.deepStrictEqual(await pageChunks(z, e, { archive: 'pdf' }), []);
    const fake = async (data) => {
      assert.match(Buffer.from(data).toString('latin1'), /^%PDF/);
      return { pages: [{ n: 3, text: 'Boil the water for one minute before drinking it. Then let it cool.' }] };
    };
    const chunks = await pageChunks(z, e, { archive: 'pdf', archiveTitle: 'Guide book', extractPdf: fake });
    assert.strictEqual(chunks.length, 1);
    assert.strictEqual(chunks[0].kind, 'pdf');
    assert.strictEqual(chunks[0].page, 3);
    assert.strictEqual(chunks[0].title, 'Guide');
    const failing = async () => ({ error: 'no text layer (a scan)' });
    assert.deepStrictEqual(await pageChunks(z, e, { archive: 'pdf', extractPdf: failing }), []);
  } finally {
    z.close();
  }
});
