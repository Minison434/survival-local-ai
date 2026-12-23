// Writes a small, real ZIM file (format 6.1, one uncompressed cluster) for tests.
// entries: [{ns, url, title, mime, content} | {ns, url, title, redirect: 'url of the target'}]
// listing: 'header' (title pointer list in the header), 'v0' or 'v1' (X/listing/titleOrdered/... entry; titlePtrPos unset).
const fs = require('fs');

const MAGIC = 72173914;
const NO_POS = 0xffffffffffffffffn;
const LISTING_MIME = 'application/octet-stream+zimlisting';

const keyOf = (it) => Buffer.from(it.ns + (it.title || it.url), 'utf8');
const byBytes = (a, b) => Buffer.compare(a, b);

function makeZim(file, { entries = [], listing = 'header' } = {}) {
  const items = entries.map((e) => ({
    ns: e.ns,
    url: e.url,
    title: e.title || '',
    mime: e.redirect !== undefined ? '' : (e.mime || 'text/html'),
    content: e.redirect !== undefined ? null : Buffer.from(e.content === undefined ? '' : e.content),
    redirect: e.redirect !== undefined ? e.redirect : null,
  }));
  const listingUrl = { v0: 'listing/titleOrdered/v0', v1: 'listing/titleOrdered/v1' }[listing];
  if (listingUrl) {
    items.push({ ns: 'X', url: listingUrl, title: '', mime: LISTING_MIME, content: null, redirect: null, listing: listing === 'v0' ? 'all' : 'articles' });
  }

  items.sort((a, b) => byBytes(Buffer.from(a.ns + a.url), Buffer.from(b.ns + b.url)));
  const index = (ns, url) => {
    const same = items.findIndex((x) => x.ns === ns && x.url === url);
    return same >= 0 ? same : items.findIndex((x) => x.url === url);
  };
  items.forEach((it) => {
    if (it.redirect !== null) {
      const t = index(it.ns, it.redirect);
      if (t < 0) throw new Error(`redirect target not found: ${it.redirect}`);
      it.target = t;
    }
  });

  // mime list
  const mimes = [];
  for (const it of items) if (it.mime && !mimes.includes(it.mime)) mimes.push(it.mime);
  const mimeBuf = Buffer.concat([...mimes.map((m) => Buffer.from(`${m}\0`, 'utf8')), Buffer.from([0])]);

  // blobs: every entry with content, in order, in the one cluster
  let blob = 0;
  items.forEach((it) => { if (it.content !== null) { it.blob = blob; blob += 1; } });

  // listing contents: entry numbers sorted by namespace + title
  const pool = items.map((it, i) => ({ it, i }));
  const titleOrder = (sel) => pool.filter(sel).sort((a, b) => byBytes(keyOf(a.it), keyOf(b.it))).map((x) => x.i);
  const listingItem = items.find((it) => it.listing);
  if (listingItem) {
    const sel = listingItem.listing === 'all' ? () => true : (x) => x.it.ns === 'C' && x.it.redirect === null;
    const order = titleOrder(sel);
    listingItem.content = Buffer.concat(order.map((n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n, 0); return b; }));
    listingItem.blob = blob;
    blob += 1;
  }
  const titleList = listing === 'header' ? titleOrder(() => true) : null;

  // directory entries
  const dirs = items.map((it) => {
    const url = Buffer.from(it.url, 'utf8');
    const title = Buffer.from(it.title, 'utf8');
    const head = Buffer.alloc(12);
    head[3] = it.ns.charCodeAt(0);
    if (it.redirect !== null) {
      head.writeUInt16LE(0xffff, 0);
      head.writeUInt32LE(it.target, 8);
    } else {
      head.writeUInt16LE(mimes.indexOf(it.mime), 0);
      const tail = Buffer.alloc(8);
      tail.writeUInt32LE(0, 0); // cluster 0
      tail.writeUInt32LE(it.blob, 4);
      return Buffer.concat([head.subarray(0, 4), Buffer.alloc(4), tail, url, Buffer.from([0]), title, Buffer.from([0])]);
    }
    return Buffer.concat([head, url, Buffer.from([0]), title, Buffer.from([0])]);
  });

  // the cluster: info byte, offsets (blobs + 1, relative to the body), data
  const blobs = items.filter((it) => it.content !== null).sort((a, b) => a.blob - b.blob).map((it) => it.content);
  const tableSize = (blobs.length + 1) * 4;
  const offs = Buffer.alloc(tableSize);
  let at = tableSize;
  blobs.forEach((b, i) => { offs.writeUInt32LE(at, i * 4); at += b.length; });
  offs.writeUInt32LE(at, blobs.length * 4);
  const cluster = Buffer.concat([Buffer.from([1]), offs, ...blobs]);

  // layout: header | mime list | directory | cluster | url pointers | title pointers | cluster pointers | checksum
  const mimeListPos = 80;
  let pos = mimeListPos + mimeBuf.length;
  const dirPositions = [];
  for (const d of dirs) { dirPositions.push(pos); pos += d.length; }
  const clusterPos = pos;
  pos += cluster.length;
  const urlPtrPos = pos;
  pos += items.length * 8;
  const titlePtrPos = titleList ? pos : null;
  if (titleList) pos += items.length * 4;
  const clusterPtrPos = pos;
  pos += 8;
  const checksumPos = pos;
  const total = checksumPos + 16;

  const out = Buffer.alloc(total);
  out.writeUInt32LE(MAGIC, 0);
  out.writeUInt16LE(6, 4);
  out.writeUInt16LE(1, 6);
  out.writeBigUInt64LE(BigInt(urlPtrPos), 32);
  out.writeBigUInt64LE(titlePtrPos === null ? NO_POS : BigInt(titlePtrPos), 40);
  out.writeBigUInt64LE(BigInt(clusterPtrPos), 48);
  out.writeBigUInt64LE(BigInt(mimeListPos), 56);
  out.writeUInt32LE(items.length ? 0 : 0xffffffff, 64);
  out.writeUInt32LE(0xffffffff, 68);
  out.writeBigUInt64LE(BigInt(checksumPos), 72);
  out.writeUInt32LE(items.length, 24);
  out.writeUInt32LE(1, 28);

  mimeBuf.copy(out, mimeListPos);
  let p = mimeListPos + mimeBuf.length;
  for (const d of dirs) { d.copy(out, p); p += d.length; }
  cluster.copy(out, clusterPos);
  dirPositions.forEach((dp, i) => out.writeBigUInt64LE(BigInt(dp), urlPtrPos + i * 8));
  if (titleList) titleList.forEach((n, i) => out.writeUInt32LE(n, titlePtrPos + i * 4));
  out.writeBigUInt64LE(BigInt(clusterPos), clusterPtrPos);
  // the last 16 bytes are the checksum (zeros here)

  fs.writeFileSync(file, out);
  return file;
}

module.exports = { makeZim };
