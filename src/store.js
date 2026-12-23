// The search index on disk, one folder per archive:
//   chunks.jsonl  one JSON per line: {url, title, heading, text, kind, page}
//   offsets.bin   u64 LE start of each line in chunks.jsonl
//   vectors.bin   dims int8 per chunk (unit vector * 127)
//   meta.json     {zim, title, dims, model, chunks, chunksBytes, lastEntry, done, ...}
const fs = require('fs');
const path = require('path');

const slug = (name) => name.replace(/\.zim$/i, '').replace(/[^a-z0-9._-]+/gi, '_');

function quantize(vec) {
  let norm = 0;
  for (const x of vec) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  const out = new Int8Array(vec.length);
  for (let i = 0; i < vec.length; i += 1) out[i] = Math.max(-127, Math.min(127, Math.round((vec[i] / norm) * 127)));
  return out;
}

class IndexWriter {
  constructor(dir, { dims, model, zim, title }) {
    fs.mkdirSync(dir, { recursive: true });
    this.dir = dir;
    const metaFile = path.join(dir, 'meta.json');
    let meta = null;
    try { meta = JSON.parse(fs.readFileSync(metaFile, 'utf8')); } catch { /* new index */ }
    if (meta && (meta.dims !== dims || meta.model !== model)) meta = null; // another model: start over
    this.meta = meta || { zim, title, dims, model, chunks: 0, chunksBytes: 0, lastEntry: -1, done: false, skipped: {} };
    this.metaFile = metaFile;
    const f = (n) => path.join(dir, n);
    // cut every file back to the last checkpoint, so a stopped build resumes cleanly
    const open = (n) => { // 'r+' (not append mode), so the file can be cut back and written at exact positions
      if (!fs.existsSync(f(n))) fs.closeSync(fs.openSync(f(n), 'w'));
      return fs.openSync(f(n), 'r+');
    };
    this.chunks = open('chunks.jsonl');
    this.offsets = open('offsets.bin');
    this.vectors = open('vectors.bin');
    fs.ftruncateSync(this.chunks, this.meta.chunksBytes);
    fs.ftruncateSync(this.offsets, this.meta.chunks * 8);
    fs.ftruncateSync(this.vectors, this.meta.chunks * dims);
    this.bytes = this.meta.chunksBytes;
  }

  /** Appends chunks ({url,title,heading,text,kind,page}) with their embeddings. */
  add(items, vectors) {
    if (items.length !== vectors.length) throw new Error('chunks and vectors differ in number');
    const lines = [];
    const offs = Buffer.alloc(items.length * 8);
    const vec = Buffer.alloc(items.length * this.meta.dims);
    items.forEach((it, i) => {
      const line = `${JSON.stringify(it)}\n`;
      offs.writeBigUInt64LE(BigInt(this.bytes), i * 8);
      this.bytes += Buffer.byteLength(line);
      lines.push(line);
      Buffer.from(quantize(vectors[i]).buffer).copy(vec, i * this.meta.dims);
    });
    const text = Buffer.from(lines.join(''));
    fs.writeSync(this.chunks, text, 0, text.length, this.bytes - text.length);
    fs.writeSync(this.offsets, offs, 0, offs.length, this.meta.chunks * 8);
    fs.writeSync(this.vectors, vec, 0, vec.length, this.meta.chunks * this.meta.dims);
    this.meta.chunks += items.length;
  }

  skip(reason) {
    this.meta.skipped[reason] = (this.meta.skipped[reason] || 0) + 1;
  }

  checkpoint(lastEntry, done = false) {
    this.meta.chunksBytes = this.bytes;
    this.meta.lastEntry = lastEntry;
    this.meta.done = done;
    this.meta.updatedAt = new Date().toISOString();
    fs.writeFileSync(this.metaFile, JSON.stringify(this.meta, null, 2));
  }

  close() {
    for (const fd of [this.chunks, this.offsets, this.vectors]) fs.closeSync(fd);
  }
}

class ArchiveIndex {
  constructor(dir) {
    this.dir = dir;
    this.meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), 'utf8'));
    this.name = path.basename(dir);
    const v = fs.readFileSync(path.join(dir, 'vectors.bin'));
    this.count = Math.min(this.meta.chunks, Math.floor(v.length / this.meta.dims));
    this.vectors = new Int8Array(v.buffer, v.byteOffset, this.count * this.meta.dims);
    this.offsets = fs.readFileSync(path.join(dir, 'offsets.bin'));
    this.fd = fs.openSync(path.join(dir, 'chunks.jsonl'), 'r');
  }

  /** The chunk with this number: {url,title,heading,text,kind,page}. */
  chunk(i) {
    const start = Number(this.offsets.readBigUInt64LE(i * 8));
    const end = i + 1 < this.count ? Number(this.offsets.readBigUInt64LE((i + 1) * 8)) : this.meta.chunksBytes;
    const buf = Buffer.alloc(end - start);
    fs.readSync(this.fd, buf, 0, buf.length, start);
    return JSON.parse(buf.toString('utf8'));
  }

  /** Best [k] chunk numbers for a unit query vector (Float32Array or array): [{i, score}] best first. */
  search(q, k) {
    const { dims } = this.meta;
    const best = []; // sorted ascending by score, at most k
    const v = this.vectors;
    for (let i = 0; i < this.count; i += 1) {
      let s = 0;
      const base = i * dims;
      for (let j = 0; j < dims; j += 1) s += q[j] * v[base + j];
      s /= 127;
      if (best.length < k || s > best[0].score) {
        const item = { i, score: s };
        let at = 0;
        while (at < best.length && best[at].score < s) at += 1;
        best.splice(at, 0, item);
        if (best.length > k) best.shift();
      }
    }
    return best.reverse();
  }

  close() {
    fs.closeSync(this.fd);
  }
}

/** All finished or partial indexes under [root]. */
function loadLibrary(root) {
  const out = [];
  if (!fs.existsSync(root)) return out;
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    try { out.push(new ArchiveIndex(path.join(root, d.name))); } catch { /* an index being created */ }
  }
  return out;
}

function unit(vec) {
  let norm = 0;
  for (const x of vec) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return Float32Array.from(vec, (x) => x / norm);
}

/** Searches every archive; returns [{archive, i, score, ...chunk}] best first. */
function searchLibrary(indexes, queryVec, k = 8) {
  const q = unit(queryVec);
  const all = [];
  for (const ix of indexes) for (const hit of ix.search(q, k)) all.push({ ix, ...hit });
  all.sort((a, b) => b.score - a.score);
  return all.slice(0, k).map((h) => ({ archive: h.ix.name, archiveTitle: h.ix.meta.title, i: h.i, score: h.score, ...h.ix.chunk(h.i) }));
}

module.exports = { slug, quantize, IndexWriter, ArchiveIndex, loadLibrary, searchLibrary, unit };
