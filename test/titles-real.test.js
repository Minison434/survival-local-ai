// Checks on the real archives: needs SLA_TEST_ZIM_DIR (the folder with the .zim files). Skipped without it.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { Zim } = require('../src/zim');
const { findPages, pageChunks } = require('../src/titles');
const { extractPdfPages } = require('../src/pdf');

const DIR = process.env.SLA_TEST_ZIM_DIR;
const skip = !DIR && 'SLA_TEST_ZIM_DIR is not set';
const fileOf = (prefix) => {
  try { return fs.readdirSync(DIR).find((f) => f.startsWith(prefix)) ? path.join(DIR, fs.readdirSync(DIR).find((f) => f.startsWith(prefix))) : null; } catch { return null; }
};

test('wikiciv (no title index in the header, v1 listing): meta, pages by name, chunks', { skip }, async () => {
  const file = fileOf('wikiciv');
  if (!file) return;
  const z = new Zim(file);
  try {
    assert.strictEqual(z.meta('Title'), 'WikiCiv');
    assert.ok(z.titleList() !== null);
    for (const name of ['acetylene', 'charcoal', 'abacus']) {
      const pages = findPages(z, [name]);
      assert.ok(pages.length >= 1, `no page for ${name}`);
      const chunks = await pageChunks(z, pages[0], { archive: 'wikiciv', archiveTitle: 'WikiCiv' });
      assert.ok(chunks.length >= 1, `no chunks for ${name}`);
      assert.ok(chunks.every((c) => c.text.trim().length > 0));
    }
  } finally {
    z.close();
  }
});

test('zimgit-water (v0 listing, pdf inside): title list, home page opens', { skip }, () => {
  const file = fileOf('zimgit-water');
  if (!file) return;
  const z = new Zim(file);
  try {
    assert.ok(z.titleList() !== null);
    const home = z.find('C', 'home');
    assert.ok(home, 'home entry');
    assert.match(home.mime, /^text\/html/);
    assert.ok(z.content(home).length > 0);
    assert.ok(findPages(z, ['home']).length >= 1);
  } finally {
    z.close();
  }
});

test('zimgit-water: a PDF page gives its text chunks through extractPdfPages', { skip, timeout: 120000 }, async () => {
  const file = fileOf('zimgit-water');
  if (!file) return;
  const z = new Zim(file);
  try {
    const e = z.find('C', 'files/Water (1).pdf');
    assert.ok(e, 'the PDF entry in namespace C');
    assert.strictEqual(e.mime, 'application/pdf');
    const chunks = await pageChunks(z, e, { archive: 'zimgit-water', archiveTitle: 'Water', extractPdf: extractPdfPages });
    assert.ok(chunks.length >= 1, 'chunks from the PDF');
    assert.ok(chunks.every((c) => c.kind === 'pdf' && c.text.trim().length > 0 && Number.isInteger(c.page) && c.page >= 1));
  } finally {
    z.close();
  }
});
