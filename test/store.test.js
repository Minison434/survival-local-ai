const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexWriter, ArchiveIndex, quantize, unit, searchLibrary, slug } = require('../src/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sla-'));
const DIMS = 8;
const vec = (i) => Array.from({ length: DIMS }, (_, j) => (j === i % DIMS ? 1 : 0.05 * (j + 1)));
const item = (n) => ({ url: `page${n}`, title: `Title ${n}`, heading: 'H', text: `text of chunk number ${n} ünïcode`, kind: 'html' });

test('slug and quantize', () => {
  assert.strictEqual(slug('appropedia_en_all_maxi_2026-02.zim'), 'appropedia_en_all_maxi_2026-02');
  assert.strictEqual(slug('a b/c.zim'), 'a_b_c');
  const q = quantize([3, 4]);
  assert.deepStrictEqual([...q], [76, 102]); // 0.6 and 0.8 of 127
  assert.deepStrictEqual([...quantize([0, 0])], [0, 0]);
});

test('write, read back, search finds the nearest chunk', () => {
  const dir = path.join(tmp(), 'ix');
  const w = new IndexWriter(dir, { dims: DIMS, model: 'm', zim: 'x.zim', title: 'X' });
  const items = [0, 1, 2, 3, 4].map(item);
  w.add(items, items.map((_, i) => vec(i)));
  w.checkpoint(10, true);
  w.close();
  const ix = new ArchiveIndex(dir);
  assert.strictEqual(ix.count, 5);
  assert.deepStrictEqual(ix.chunk(3), items[3]);
  const hits = ix.search(unit(vec(2)), 2);
  assert.strictEqual(hits[0].i, 2);
  assert.ok(hits[0].score > hits[1].score);
  const lib = searchLibrary([ix], vec(4), 1);
  assert.strictEqual(lib[0].url, 'page4');
  assert.strictEqual(lib[0].title, 'Title 4');
  assert.strictEqual(lib[0].archiveTitle, 'X');
  ix.close();
});

test('resume cuts the files back to the last checkpoint', () => {
  const dir = path.join(tmp(), 'ix');
  let w = new IndexWriter(dir, { dims: DIMS, model: 'm', zim: 'x.zim', title: 'X' });
  w.add([item(0), item(1)], [vec(0), vec(1)]);
  w.checkpoint(5);
  w.add([item(2)], [vec(2)]); // never checkpointed: the build was killed here
  w.close();
  w = new IndexWriter(dir, { dims: DIMS, model: 'm', zim: 'x.zim', title: 'X' });
  assert.strictEqual(w.meta.chunks, 2);
  assert.strictEqual(w.meta.lastEntry, 5);
  w.add([item(9)], [vec(3)]);
  w.checkpoint(8, true);
  w.close();
  const ix = new ArchiveIndex(dir);
  assert.strictEqual(ix.count, 3);
  assert.strictEqual(ix.chunk(2).url, 'page9');
  ix.close();
});

test('a different embedding model starts the index over', () => {
  const dir = path.join(tmp(), 'ix');
  let w = new IndexWriter(dir, { dims: DIMS, model: 'm1', zim: 'x.zim', title: 'X' });
  w.add([item(0)], [vec(0)]);
  w.checkpoint(1);
  w.close();
  w = new IndexWriter(dir, { dims: DIMS, model: 'm2', zim: 'x.zim', title: 'X' });
  assert.strictEqual(w.meta.chunks, 0);
  w.close();
});

test('chunks and vectors must match in number', () => {
  const w = new IndexWriter(path.join(tmp(), 'ix'), { dims: DIMS, model: 'm', zim: 'x.zim', title: 'X' });
  assert.throws(() => w.add([item(0)], []), /differ/);
  w.close();
});
