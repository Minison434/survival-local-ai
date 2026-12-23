const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexWriter, ArchiveIndex } = require('../src/store');
const { run, matches, QUESTIONS } = require('../tools/eval');
const { REWRITE_SYSTEM } = require('../src/query');

const DIMS = 32;
const oneHot = (i) => Array.from({ length: DIMS }, (_, j) => (j === i ? 1 : 0));
const SETTINGS = { topK: 8, num_ctx: 8192 };

/** An index with one source per question: the vector of question i points at source i, the text holds its first expected word. */
function library(texts) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sla-eval-')), 'lib');
  const w = new IndexWriter(dir, { dims: DIMS, model: 'm', zim: 'lib.zim', title: 'Eval library' });
  const items = texts.map((text, i) => ({ url: `page-${i}`, title: `Article ${i}`, heading: '', text, kind: 'html' }));
  w.add(items, texts.map((_, i) => oneHot(i)));
  w.checkpoint(texts.length, true);
  w.close();
  return new ArchiveIndex(dir);
}

/** Fake backend: each question text gets its own one-hot vector; the chat answers with a non-JSON text (the rewrite fails). */
function fakeBackend(questions) {
  const pos = new Map(questions.map((q, i) => [q.q, i]));
  return {
    embed: async (texts) => texts.map((t) => oneHot(pos.has(t) ? pos.get(t) : DIMS - 1)),
    chat: async (req) => {
      if (req.messages[0].content === REWRITE_SYSTEM) return { content: 'not json', thinking: '' };
      throw new Error('no chat in eval');
    },
  };
}

const sourceText = (q) => `Notes: ${q.expect[0]} is covered here.`;

test('the question set: 20 questions, 10 ru and 10 en, every one with expected words', () => {
  assert.strictEqual(QUESTIONS.length, 20);
  assert.strictEqual(QUESTIONS.filter((q) => q.lang === 'ru').length, 10);
  assert.strictEqual(QUESTIONS.filter((q) => q.lang === 'en').length, 10);
  for (const q of QUESTIONS) {
    assert.ok(Array.isArray(q.expect) && q.expect.length > 0, q.q);
    assert.ok(q.expect.every((w) => typeof w === 'string' && w.length > 0), q.q);
  }
});

test('matches: whole words, no case, in title, heading or text', () => {
  assert.ok(matches({ title: 'Boiling water', heading: '', text: '' }, ['boiling']));
  assert.ok(matches({ title: '', heading: 'Tinder', text: '' }, ['TINDER']));
  assert.ok(matches({ title: '', heading: '', text: 'use a Lean-to roof' }, ['lean-to']));
  assert.ok(!matches({ title: '', heading: '', text: 'boiled eggs' }, ['boil']));
  assert.ok(!matches({ title: '', heading: '', text: 'scpr' }, ['CPR']));
});

test('run: all 20 questions hit at the first source with fake deps; rewrite failures are counted', async () => {
  const ix = library(QUESTIONS.map(sourceText));
  const lines = [];
  const res = await run({
    settings: SETTINGS,
    indexes: [ix],
    unindexed: [],
    zimFor: () => null,
    backend: fakeBackend(QUESTIONS),
    extractPdf: null,
    noModel: false,
    out: (l) => lines.push(l),
  });
  ix.close();
  assert.strictEqual(res.code, 0);
  assert.deepStrictEqual(res.ru, { hit: 10, total: 10 });
  assert.deepStrictEqual(res.en, { hit: 10, total: 10 });
  assert.deepStrictEqual(res.all, { hit: 20, total: 20 });
  assert.strictEqual(res.rewriteFailed, 20);
  assert.ok(res.rows.every((r) => r.hit && r.source === 1));
  assert.strictEqual(lines.filter((l) => /^(hit|miss) /.test(l)).length, 20);
  assert.ok(lines.includes('ru: 10/10'));
  assert.ok(lines.includes('en: 10/10'));
  assert.ok(lines.includes('all: 20/20'));
  assert.ok(lines.some((l) => l.includes('ok:false): 20 of 20')));
});

test('run: a source without the expected word is a miss, counted per language', async () => {
  const texts = QUESTIONS.map(sourceText);
  const ruIdx = QUESTIONS.findIndex((q) => q.lang === 'ru');
  const enIdx = QUESTIONS.findIndex((q) => q.lang === 'en');
  texts[ruIdx] = 'Something else entirely.';
  texts[enIdx] = 'Something else entirely.';
  const ix = library(texts);
  const res = await run({
    settings: SETTINGS,
    indexes: [ix],
    unindexed: [],
    zimFor: () => null,
    backend: fakeBackend(QUESTIONS),
    noModel: true,
    out: () => {},
  });
  ix.close();
  assert.deepStrictEqual(res.ru, { hit: 9, total: 10 });
  assert.deepStrictEqual(res.en, { hit: 9, total: 10 });
  assert.deepStrictEqual(res.all, { hit: 18, total: 20 });
  assert.strictEqual(res.rewriteFailed, 0);
  assert.strictEqual(res.rows[ruIdx].hit, false);
  assert.strictEqual(res.rows[ruIdx].source, 0);
});

test('run: no archives gives a message and code 1', async () => {
  const lines = [];
  const res = await run({
    settings: SETTINGS,
    indexes: [],
    unindexed: [],
    zimFor: () => null,
    backend: fakeBackend(QUESTIONS),
    zimDir: '/nowhere',
    out: (l) => lines.push(l),
  });
  assert.strictEqual(res.code, 1);
  assert.strictEqual(lines.length, 1);
  assert.match(lines[0], /No archives found in \/nowhere/);
});
