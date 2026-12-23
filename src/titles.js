// Finds pages in an archive by name, without an index: exact article paths first, then title prefixes.
// Redirects are followed to their target. Only HTML pages and PDFs are returned.
const { htmlTitle, htmlToText, chunkText } = require('./text');

const TEXT_MIMES = ['text/html', 'application/pdf'];
const MAX_REDIRECTS = 8;
const MAX_PDF_BYTES = 20 * 1024 * 1024;
const MAX_CHUNKS_PER_PAGE = 400;
const NAMESPACES = ['C', 'A'];
// Sections of Wikipedia-like pages that are not content (no facts to cite).
const SKIP_HEADINGS = new Set(['references', 'external links', 'see also', 'notes', 'further reading', 'bibliography', 'примечания', 'ссылки', 'литература', 'см. также']);

/** Spellings of one name worth trying: as is, first letter up, sentence case, title case, lower, upper (short only). */
function variants(name) {
  const s = String(name || '').trim();
  if (!s) return [];
  const cap = (w) => w.charAt(0).toUpperCase() + w.slice(1);
  const out = [
    s,
    cap(s),
    cap(s.toLowerCase()),
    s.split(/\s+/).map((w) => cap(w.toLowerCase())).join(' '),
    s.toLowerCase(),
  ];
  if (s.length <= 5) out.push(s.toUpperCase());
  return [...new Set(out)];
}

/** The entry a redirect ends at (up to MAX_REDIRECTS hops), or null when it is still a redirect. */
function resolveEntry(zim, e) {
  let x = e;
  for (let hops = 0; x.redirect !== null && hops < MAX_REDIRECTS; hops += 1) x = zim.entry(x.redirect);
  return x.redirect === null ? x : null;
}

/**
 * Pages for these names: {maxPages=8, perName=2}. Exact paths in namespace C, then A, for every spelling first;
 * then title prefixes, shortest titles first, at most [perName] per name. Returns entries (redirects resolved, no duplicates).
 */
function findPages(zim, names, { maxPages = 8, perName = 2 } = {}) {
  const out = [];
  const seen = new Set();
  const add = (e) => {
    const t = resolveEntry(zim, e);
    if (!t || t.cluster === null) return false;
    if (!TEXT_MIMES.includes(t.mime.split(';')[0])) return false;
    const key = `${t.ns}\0${t.url}`;
    if (seen.has(key)) return false;
    seen.add(key);
    out.push(t);
    return true;
  };
  const list = [...new Set((names || []).map((n) => String(n || '').trim()).filter(Boolean))];

  for (const name of list) {
    for (const v of variants(name)) {
      for (const ns of NAMESPACES) {
        if (out.length >= maxPages) return out;
        const e = zim.find(ns, v);
        if (e) add(e);
      }
    }
  }

  for (const name of list) {
    const pool = [];
    for (const v of variants(name)) {
      for (const ns of NAMESPACES) pool.push(...zim.findTitle(ns, v, 50));
    }
    pool.sort((a, b) => a.title.length - b.title.length);
    let taken = 0;
    for (const e of pool) {
      if (taken >= perName || out.length >= maxPages) break;
      if (add(e)) taken += 1;
    }
  }
  return out;
}

/**
 * Chunks of one page (as found by findPages): [{archive, archiveTitle, url, ns, title, heading, text, kind, page?, seq}].
 * [extractPdf](buffer) -> {pages:[{n,text}]} or {error}. PDFs over 20 MB are skipped. At most 400 chunks.
 */
async function pageChunks(zim, entry, { archive, archiveTitle, extractPdf } = {}) {
  const e = resolveEntry(zim, entry);
  if (!e || e.cluster === null) return [];
  const mime = e.mime.split(';')[0];
  const items = [];
  if (mime === 'text/html') {
    const html = zim.content(e).toString('utf8');
    const title = htmlTitle(html) || e.title;
    for (const c of chunkText(htmlToText(html))) {
      if (SKIP_HEADINGS.has(String(c.heading || '').trim().toLowerCase())) continue;
      items.push({ archive, archiveTitle, url: e.url, ns: e.ns, title, heading: c.heading, text: c.text, kind: 'html' });
    }
  } else if (mime === 'application/pdf') {
    if (!extractPdf) return [];
    const data = zim.content(e);
    if (data.length > MAX_PDF_BYTES) return [];
    const r = await extractPdf(data);
    if (!r || r.error || !Array.isArray(r.pages)) return [];
    for (const p of r.pages) {
      for (const c of chunkText(p.text)) {
        items.push({ archive, archiveTitle, url: e.url, ns: e.ns, title: e.title, heading: c.heading, text: c.text, kind: 'pdf', page: p.n });
      }
    }
  } else {
    return [];
  }
  return items.slice(0, MAX_CHUNKS_PER_PAGE).map((it, seq) => ({ ...it, seq }));
}

module.exports = { variants, findPages, pageChunks, resolveEntry, MAX_PDF_BYTES };
