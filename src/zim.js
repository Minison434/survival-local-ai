// Reader for ZIM files (the Kiwix archive format): header, directory entries, clusters (none, zstd, or xz via the system `xz` tool).
// It reads only what it needs, so a 200 GB file is fine. Spec: https://wiki.openzim.org/wiki/ZIM_file_format
const fs = require('fs');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const MAGIC = 72173914;
const HEADER = 80;

class Zim {
  constructor(file) {
    this.file = file;
    this.fd = fs.openSync(file, 'r');
    const h = this.read(0, HEADER);
    if (h.length < HEADER || h.readUInt32LE(0) !== MAGIC) {
      fs.closeSync(this.fd);
      throw new Error(`${file}: not a ZIM file`);
    }
    this.major = h.readUInt16LE(4);
    this.minor = h.readUInt16LE(6);
    this.entryCount = h.readUInt32LE(24);
    this.clusterCount = h.readUInt32LE(28);
    this.urlPtrPos = Number(h.readBigUInt64LE(32));
    this.titlePtrRaw = h.readBigUInt64LE(40);
    this.titlePtrPos = Number(this.titlePtrRaw);
    this.fileSize = fs.fstatSync(this.fd).size;
    this.titles = undefined; // title list, opened on first use (see titleList)
    this.clusterPtrPos = Number(h.readBigUInt64LE(48));
    this.mimeListPos = Number(h.readBigUInt64LE(56));
    this.mainPage = h.readUInt32LE(64);
    this.checksumPos = Number(h.readBigUInt64LE(72));
    this.mimes = this.readMimes();
    this.clusterCache = new Map();
  }

  close() {
    fs.closeSync(this.fd);
  }

  read(pos, len) {
    const buf = Buffer.alloc(len);
    const got = fs.readSync(this.fd, buf, 0, len, pos);
    return got === len ? buf : buf.subarray(0, got);
  }

  readMimes() {
    const buf = this.read(this.mimeListPos, 4096);
    const out = [];
    let start = 0;
    for (let i = 0; i < buf.length; i += 1) {
      if (buf[i] === 0) {
        if (i === start) break;
        out.push(buf.toString('utf8', start, i));
        start = i + 1;
      }
    }
    return out;
  }

  /** The directory entry with this index: {index, ns, mime, url, title, redirect, cluster, blob}. */
  entry(index) {
    if (index < 0 || index >= this.entryCount) throw new Error('entry out of range');
    const pos = Number(this.read(this.urlPtrPos + index * 8, 8).readBigUInt64LE(0));
    const b = this.read(pos, 2048);
    const mimeIdx = b.readUInt16LE(0);
    const ns = String.fromCharCode(b[3]);
    const e = { index, ns, redirect: null, cluster: null, blob: null };
    let at;
    if (mimeIdx === 0xffff) {
      e.redirect = b.readUInt32LE(8);
      at = 12;
    } else if (mimeIdx === 0xfffe || mimeIdx === 0xfffd) {
      at = 8; // link target or deleted entry: no content
    } else {
      e.cluster = b.readUInt32LE(8);
      e.blob = b.readUInt32LE(12);
      at = 16;
    }
    const z1 = b.indexOf(0, at);
    const z2 = b.indexOf(0, z1 + 1);
    e.url = b.toString('utf8', at, z1);
    e.title = b.toString('utf8', z1 + 1, z2) || e.url;
    e.mime = mimeIdx < this.mimes.length ? this.mimes[mimeIdx] : '';
    return e;
  }

  clusterBounds(n) {
    const start = Number(this.read(this.clusterPtrPos + n * 8, 8).readBigUInt64LE(0));
    const end = n + 1 < this.clusterCount ? Number(this.read(this.clusterPtrPos + (n + 1) * 8, 8).readBigUInt64LE(0)) : this.checksumPos;
    return { start, end };
  }

  /** The decompressed cluster as {data, offsets}; blob i is data[offsets[i], offsets[i+1]). A few are cached. */
  cluster(n) {
    if (this.clusterCache.has(n)) return this.clusterCache.get(n);
    const { start, end } = this.clusterBounds(n);
    const raw = this.read(start, end - start);
    const info = raw[0];
    const comp = info & 0x0f;
    const wide = (info & 0x10) !== 0;
    const body = raw.subarray(1);
    let data;
    if (comp === 0 || comp === 1) data = body;
    else if (comp === 5) data = zlib.zstdDecompressSync(body);
    else if (comp === 4) {
      const r = spawnSync('xz', ['-dc'], { input: body, maxBuffer: 1 << 30 });
      if (!r.stdout || !r.stdout.length) throw new Error('this archive needs the xz tool, which failed or is missing');
      data = r.stdout;
    } else throw new Error(`unknown cluster compression ${comp}`);
    const w = wide ? 8 : 4;
    const first = wide ? Number(data.readBigUInt64LE(0)) : data.readUInt32LE(0);
    const count = first / w;
    const offsets = new Array(count);
    for (let i = 0; i < count; i += 1) offsets[i] = wide ? Number(data.readBigUInt64LE(i * w)) : data.readUInt32LE(i * w);
    const value = { data, offsets };
    if (this.clusterCache.size >= 8) this.clusterCache.delete(this.clusterCache.keys().next().value);
    this.clusterCache.set(n, value);
    return value;
  }

  /** The bytes of an entry; redirects are followed. */
  content(entry) {
    let e = entry;
    for (let hops = 0; e.redirect !== null && hops < 8; hops += 1) e = this.entry(e.redirect);
    if (e.cluster === null) return Buffer.alloc(0);
    const { data, offsets } = this.cluster(e.cluster);
    return data.subarray(offsets[e.blob], offsets[e.blob + 1]);
  }

  /** Compression of the first cluster: 'none', 'zstd' or 'xz'. */
  compression() {
    const c = this.read(this.clusterBounds(0).start, 1)[0] & 0x0f;
    return { 0: 'none', 1: 'none', 4: 'xz', 5: 'zstd' }[c] || `unknown(${c})`;
  }

  /** The entry with this namespace and url (binary search over the sorted url list), or null. */
  find(ns, url) {
    const want = Buffer.from(ns + url, 'utf8');
    let lo = 0;
    let hi = this.entryCount - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const e = this.entry(mid);
      const c = Buffer.compare(Buffer.from(e.ns + e.url, 'utf8'), want);
      if (c === 0) return e;
      if (c < 0) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  /** An entry by path as written in a page: tries the content namespace first, then the old image and article ones. */
  findPath(p) {
    let clean = p;
    while (clean.startsWith('/')) clean = clean.slice(1);
    try { clean = decodeURIComponent(clean); } catch { /* keep the raw path */ }
    for (const ns of ['C', 'I', 'A']) {
      const e = this.find(ns, clean);
      if (e) return e;
    }
    return null;
  }

  /** A metadata value from the M namespace (Title, Description, Language, ...), or ''. */
  meta(key) {
    const e = this.find('M', key);
    return e ? this.content(e).toString('utf8') : '';
  }

  /**
   * Where the bytes of an entry lie on disk: {pos, len}. Only for uncompressed clusters, otherwise null.
   */
  rawLocation(e) {
    if (e.cluster === null) return null;
    const { start } = this.clusterBounds(e.cluster);
    const info = this.read(start, 1)[0];
    const comp = info & 0x0f;
    if (comp !== 0 && comp !== 1) return null;
    const w = (info & 0x10) !== 0 ? 8 : 4;
    const body = start + 1;
    const first = w === 8 ? Number(this.read(body, 8).readBigUInt64LE(0)) : this.read(body, 4).readUInt32LE(0);
    if (e.blob + 1 >= first / w) throw new Error('blob out of range');
    const pair = this.read(body + e.blob * w, 2 * w);
    const a = w === 8 ? Number(pair.readBigUInt64LE(0)) : pair.readUInt32LE(0);
    const b = w === 8 ? Number(pair.readBigUInt64LE(8)) : pair.readUInt32LE(4);
    return { pos: body + a, len: b - a };
  }

  /**
   * The title pointer list: {count, at(i)} where at(i) is the number of the entry at place i (sorted by namespace + title),
   * or null when the archive has none. Sources in order: X 'listing/titleOrdered/v0', then .../v1, then the header's titlePtrPos.
   */
  titleList() {
    if (this.titles === undefined) this.titles = this.openTitleList();
    return this.titles;
  }

  openTitleList() {
    for (const url of ['listing/titleOrdered/v0', 'listing/titleordered/v0', 'listing/titleOrdered/v1', 'listing/titleordered/v1']) {
      const e = this.find('X', url);
      if (e) return this.listingList(e);
    }
    if (this.titlePtrRaw !== 0xffffffffffffffffn && this.titlePtrPos > 0 && this.titlePtrPos + this.entryCount * 4 <= this.fileSize) {
      const pos = this.titlePtrPos;
      return { count: this.entryCount, at: (i) => (i >= 0 && i < this.entryCount ? this.read(pos + i * 4, 4).readUInt32LE(0) : null) };
    }
    return null;
  }

  /** A listing entry (uint32 LE numbers): read on demand, straight from the file when its cluster is not compressed. */
  listingList(e) {
    const raw = this.rawLocation(e);
    if (raw) {
      const count = Math.floor(raw.len / 4);
      return { count, at: (i) => (i >= 0 && i < count ? this.read(raw.pos + i * 4, 4).readUInt32LE(0) : null) };
    }
    const count = Math.floor(this.content(e).length / 4);
    return { count, at: (i) => (i >= 0 && i < count ? this.content(e).readUInt32LE(i * 4) : null) };
  }

  /**
   * Entries whose title starts with [prefix] in namespace [ns]: up to [limit], in title order.
   * Binary search for the first title not less than ns+prefix (byte order), then forward while it still matches.
   */
  findTitle(ns, prefix, limit = 20) {
    const list = this.titleList();
    if (!list || limit <= 0) return [];
    const want = Buffer.from(ns + prefix, 'utf8');
    let lo = 0;
    let hi = list.count;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const e = this.entry(list.at(mid));
      if (Buffer.compare(Buffer.from(e.ns + e.title, 'utf8'), want) < 0) lo = mid + 1;
      else hi = mid;
    }
    const out = [];
    for (let i = lo; i < list.count && out.length < limit; i += 1) {
      const e = this.entry(list.at(i));
      if (e.ns !== ns || !e.title.startsWith(prefix)) break;
      out.push(e);
    }
    return out;
  }

  /** Every readable page: HTML in the content namespace (C, or A in old archives), without redirects. */
  *articles() {
    for (let i = 0; i < this.entryCount; i += 1) {
      const e = this.entry(i);
      if (e.redirect !== null || e.cluster === null) continue;
      if ((e.ns === 'C' || e.ns === 'A') && e.mime.startsWith('text/html')) yield e;
    }
  }
}

module.exports = { Zim };
