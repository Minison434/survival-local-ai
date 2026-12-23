// Builds the search index of one archive: pages and PDFs are turned into text, cut into chunks and embedded.
// Stoppable and resumable: progress is saved after every batch of pages.
const path = require('path');
const { Zim } = require('./zim');
const { htmlTitle, htmlToText, chunkText } = require('./text');
const { IndexWriter, slug } = require('./store');

const MIN_PAGE_CHARS = 200;
const FLUSH_CHUNKS = 16;

/** Pages of an archive that are worth indexing, from entry number [from] on. */
function* sources(zim, from) {
  for (let i = from; i < zim.entryCount; i += 1) {
    const e = zim.entry(i);
    if (e.redirect !== null || e.cluster === null) continue;
    if (e.ns !== 'C' && e.ns !== 'A') continue;
    const mime = e.mime.split(';')[0];
    if (mime === 'text/html' || mime === 'application/pdf') yield { e, mime };
  }
}

/**
 * [embed](texts) -> vectors. [extractPdf](buffer) -> {pages:[{n,text}]} or {error}.
 * Returns the index meta. Options: max (stop after this many sources, for tests), onProgress(info), signal.
 */
async function buildIndex({ zimPath, outRoot, embed, dims, model, extractPdf, max = Infinity, onProgress = () => {}, signal, size = 1000, overlap = 150 }) {
  const zim = new Zim(zimPath);
  const dir = path.join(outRoot, slug(path.basename(zimPath)));
  const title = zim.meta('Title') || path.basename(zimPath);
  const w = new IndexWriter(dir, { dims, model, zim: path.basename(zimPath), title });
  let pending = [];
  let seen = 0;
  let last = w.meta.lastEntry;
  const t0 = Date.now();

  const flush = async () => {
    while (pending.length) {
      const part = pending.splice(0, FLUSH_CHUNKS);
      w.add(part, await embed(part.map((c) => (c.title ? `${c.title}\n${c.text}` : c.text))));
    }
  };

  try {
    for (const { e, mime } of sources(zim, w.meta.lastEntry + 1)) {
      if (signal && signal.aborted) break;
      if (seen >= max) break;
      seen += 1;
      let items = [];
      try {
        const raw = zim.content(e);
        if (mime === 'text/html') {
          const html = raw.toString('utf8');
          const text = htmlToText(html);
          if (text.length < MIN_PAGE_CHARS) w.skip('short page');
          else {
            const t = htmlTitle(html) || e.title;
            items = chunkText(text, { size, overlap }).map((c) => ({ url: e.url, title: t, heading: c.heading, text: c.text, kind: 'html' }));
          }
        } else if (extractPdf) {
          const r = await extractPdf(raw);
          if (r.error) w.skip(/scan/.test(r.error) ? 'scanned pdf' : 'unreadable pdf');
          else {
            for (const p of r.pages) {
              for (const c of chunkText(p.text, { size, overlap })) items.push({ url: e.url, title: e.title, heading: c.heading, text: c.text, kind: 'pdf', page: p.n });
            }
          }
        }
      } catch (err) {
        w.skip('error');
      }
      pending.push(...items);
      last = e.index;
      if (pending.length >= FLUSH_CHUNKS * 4) {
        await flush();
        w.checkpoint(last);
        onProgress({ entry: e.index, of: zim.entryCount, chunks: w.meta.chunks, seconds: Math.round((Date.now() - t0) / 1000) });
      }
    }
    await flush();
    const finished = !(signal && signal.aborted) && seen < max;
    w.checkpoint(finished ? zim.entryCount : last, finished);
    onProgress({ entry: last, of: zim.entryCount, chunks: w.meta.chunks, seconds: Math.round((Date.now() - t0) / 1000), done: finished });
    return w.meta;
  } finally {
    w.close();
    zim.close();
  }
}

module.exports = { buildIndex, sources };
