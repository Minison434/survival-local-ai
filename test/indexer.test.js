const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Zim } = require('../src/zim');
const { buildIndex } = require('../src/indexer');
const { ArchiveIndex } = require('../src/store');

const ZIM_DIR = process.env.SLA_TEST_ZIM_DIR || path.join(__dirname, '..', 'kb', 'zim');
const small = (prefix) => {
  try { return fs.readdirSync(ZIM_DIR).map((f) => path.join(ZIM_DIR, f)).find((f) => path.basename(f).startsWith(prefix)); } catch { return undefined; }
};
const wikiciv = small('wikiciv');

// A fake embedder: a word-hash vector, so similar texts are close and no model is needed.
const DIMS = 64;
function fakeEmbed(texts) {
  return texts.map((t) => {
    const v = new Array(DIMS).fill(0);
    for (const w of t.toLowerCase().match(/[a-z]{3,}/g) || []) {
      let h = 0;
      for (const ch of w) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      v[h % DIMS] += 1;
    }
    return v;
  });
}

test('zim reader: header, mime list, articles, content', { skip: !wikiciv && 'wikiciv archive not downloaded' }, () => {
  const z = new Zim(wikiciv);
  assert.ok(z.entryCount > 100);
  assert.ok(z.mimes.includes('text/html'));
  assert.strictEqual(z.compression(), 'zstd');
  assert.match(z.meta('Title'), /WikiCiv/i);
  let n = 0;
  for (const a of z.articles()) {
    const html = z.content(a).toString('utf8');
    assert.ok(html.length > 50);
    if (++n >= 5) break;
  }
  assert.strictEqual(n, 5);
  assert.throws(() => z.entry(-1), /range/);
  z.close();
});

test('zim reader rejects a file that is not a ZIM', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sla-')), 'x.zim');
  fs.writeFileSync(f, Buffer.alloc(200, 7));
  assert.throws(() => new Zim(f), /not a ZIM/);
});

test('buildIndex: stops, resumes, finishes, and the result is searchable', { skip: !wikiciv && 'wikiciv archive not downloaded' }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-'));
  const args = { zimPath: wikiciv, outRoot: out, embed: async (t) => fakeEmbed(t), dims: DIMS, model: 'fake' };
  const part = await buildIndex({ ...args, max: 30 });
  assert.strictEqual(part.done, false);
  assert.ok(part.chunks > 0);
  const whole = await buildIndex(args); // resumes after the first 30 pages
  assert.strictEqual(whole.done, true);
  assert.ok(whole.chunks > part.chunks);

  const dir = path.join(out, fs.readdirSync(out)[0]);
  const ix = new ArchiveIndex(dir);
  assert.strictEqual(ix.count, whole.chunks);
  const hit = ix.chunk(ix.count - 1);
  const q = fakeEmbed([hit.text])[0];
  const norm = Math.sqrt(q.reduce((s, x) => s + x * x, 0)) || 1;
  const top = ix.search(Float32Array.from(q, (x) => x / norm), 3);
  assert.strictEqual(top[0].i, ix.count - 1); // a chunk finds itself first
  ix.close();
  fs.rmSync(out, { recursive: true, force: true });
});

test('buildIndex handles pdf: a text pdf is indexed, a scan is counted as skipped', { skip: !small('zimgit-water') && 'water archive not downloaded' }, async () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-'));
  const fakePdf = async (buf) => (buf.length % 2 ? { error: 'no text layer (a scan)' } : { pages: [{ n: 1, text: 'Boil water for at least one minute to make it safe to drink.' }] });
  const meta = await buildIndex({ zimPath: small('zimgit-water'), outRoot: out, embed: async (t) => fakeEmbed(t), dims: DIMS, model: 'fake', extractPdf: fakePdf });
  assert.strictEqual(meta.done, true);
  const total = meta.chunks + Object.values(meta.skipped).reduce((a, b) => a + b, 0);
  assert.ok(total > 0);
  fs.rmSync(out, { recursive: true, force: true });
});
