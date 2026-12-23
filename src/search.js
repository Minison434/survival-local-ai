// Searches the question over the archives. Indexed archives: by vectors. Archives without an index: their pages are read
// on the spot (titles, then BM25 over the chunks; the best 40 also get vectors). Both lists are merged by reciprocal rank fusion.
const { findPages, pageChunks } = require('./titles');
const { unit } = require('./store');
const { STOP_WORDS, guessTitles } = require('./query');

const K1 = 1.5;
const B = 0.75;
const RRF_K = 60;
const PER_QUERY = 40;
const VEC_FLOOR = 0.3;
const BM25_EMBED = 40;
const PER_PAGE = 2;
const FEW_PAGES = 3;
const MAX_TEXT = 2600;
const LIST_ITEM = /^\s*(-|\d+[.)])\s/;
const LIST_ITEM_LINE = /^\s*(-|\d+[.)])\s/m;

const cancelled = (signal) => { if (signal && signal.aborted) throw new Error('Cancelled'); };

/** Terms of a text: lowercase letters and digits, no stop words, English plurals "s" cut from long Latin words. */
function tokens(text) {
  const out = [];
  for (const w of String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
    if (STOP_WORDS.has(w)) continue;
    out.push(/^[a-z]+$/.test(w) && w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w);
  }
  return out;
}

function docOf(p) {
  const tf = new Map();
  const all = tokens(`${p.title} ${p.heading} ${p.text}`);
  for (const t of all) tf.set(t, (tf.get(t) || 0) + 1);
  return { tf, len: all.length };
}

/** BM25 score of each doc ({tf, len}) for the set of query terms. */
function bm25(docs, terms) {
  const n = docs.length;
  if (!n || !terms.size) return docs.map(() => 0);
  const avg = docs.reduce((s, d) => s + d.len, 0) / n || 1;
  const df = new Map();
  for (const t of terms) df.set(t, docs.reduce((s, d) => s + (d.tf.has(t) ? 1 : 0), 0));
  return docs.map((d) => {
    let s = 0;
    for (const t of terms) {
      const f = d.tf.get(t);
      if (!f) continue;
      const k = df.get(t);
      const idf = Math.log(1 + (n - k + 0.5) / (k + 0.5));
      s += idf * (f * (K1 + 1)) / (f + K1 * (1 - B + B * d.len / avg));
    }
    return s;
  });
}

function dot(a, b) {
  let s = 0;
  for (let i = 0; i < a.length; i += 1) s += a[i] * b[i];
  return s;
}

/** Length of the longest suffix of [a] that is a prefix of [b] (at most 300), or 0. */
function overlap(a, b) {
  for (let k = Math.min(300, a.length, b.length); k > 0; k -= 1) {
    if (a.slice(a.length - k) === b.slice(0, k)) return k;
  }
  return 0;
}

/** The last non-empty line is a list item or ends with a colon. */
function endsWithItem(text) {
  const lines = String(text).split('\n').map((s) => s.trim()).filter(Boolean);
  const last = lines[lines.length - 1] || '';
  return LIST_ITEM.test(last) || last.endsWith(':');
}

/** A chunk of an indexed archive as a piece of the result. */
function indexPiece(ix, i, c = ix.chunk(i)) {
  return {
    key: `i\0${ix.name}\0${i}`,
    archive: ix.name,
    archiveTitle: ix.meta.title,
    ns: 'C',
    url: c.url,
    title: c.title,
    heading: c.heading,
    text: c.text,
    kind: c.kind,
    page: c.page,
    _ix: ix,
    _i: i,
  };
}

/**
 * {question, queries, titles, indexes, unindexed, zimFor, embed(texts, signal), topK, extractPdf, signal}.
 * indexes: ArchiveIndex[]; unindexed: [{archive, title}]; zimFor(archive) -> Zim. Returns {hits, warnings}.
 */
async function search({ question = '', queries = [], titles = [], indexes = [], unindexed = [], zimFor, embed, topK = 8, extractPdf, signal }) {
  const warnings = [];
  const vq = [...new Set([question, ...queries].map((s) => String(s || '').trim()).filter(Boolean))];
  if (!indexes.length && !unindexed.length) return { hits: [], warnings };
  cancelled(signal);

  // pages of the archives without an index
  const pageItems = [];
  const pageMap = new Map();
  const seenText = new Set();
  const names = [...titles, ...queries, ...(question && question.length <= 80 ? [question] : [])];
  for (const a of unindexed) {
    cancelled(signal);
    let zim = null;
    let entries = [];
    try {
      zim = zimFor(a.archive);
      if (!zim) throw new Error('no such archive');
      entries = findPages(zim, names);
      // almost nothing by whole names: try the words of the English queries too ("water disinfection" -> "Water")
      if (entries.length < FEW_PAGES) entries = findPages(zim, [...names, ...queries.flatMap(guessTitles)]);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      warnings.push(`archive-error:${a.archive}`);
      continue;
    }
    // one broken page (a bad PDF, say) skips only that page; the other pages of the archive still count
    for (const entry of entries) {
      try {
        const items = await pageChunks(zim, entry, { archive: a.archive, archiveTitle: a.title, extractPdf });
        for (const it of items) {
          const dk = `${a.archive}\0${it.url}\0${it.text}`;
          if (seenText.has(dk)) continue;
          seenText.add(dk);
          const pk = `${a.archive}\0${it.ns}\0${it.url}`;
          const piece = { ...it, key: `p\0${pk}\0${it.seq}`, _pk: pk, _seq: it.seq };
          pageItems.push(piece);
          pageMap.set(`${pk}\0${it.seq}`, piece);
        }
      } catch (e) {
        if (signal && signal.aborted) throw e;
        warnings.push(`archive-error:${a.archive}`); // the final list keeps one copy
      }
    }
  }
  cancelled(signal);

  // (а) the vectors of the question and the queries: only when there is something to rank
  let qVecs = null;
  if (vq.length && (indexes.length || pageItems.length)) {
    try {
      qVecs = (await embed(vq, signal)).map((v) => unit(v));
      cancelled(signal);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      if (!pageItems.length) throw e;
      warnings.push('no-embeddings');
    }
  }

  // (б) indexed chunks: the best per key over the queries, cosine from VEC_FLOOR, PER_QUERY per query
  const cands = new Map(); // key -> piece of an indexed chunk
  const idxCos = new Map(); // key -> best cosine
  if (qVecs) {
    for (const q of qVecs) {
      for (const ix of indexes) {
        for (const h of ix.search(q, PER_QUERY)) {
          if (h.score < VEC_FLOOR) continue;
          const key = `i\0${ix.name}\0${h.i}`;
          if (!idxCos.has(key) || h.score > idxCos.get(key)) {
            idxCos.set(key, h.score);
            cands.set(key, indexPiece(ix, h.i));
          }
        }
      }
    }
  }
  // a page chunk with the same archive, url and text as an indexed candidate is dropped: the indexed one stays
  const indexedText = new Set([...cands.values()].map((p) => `${p.archive}\0${p.url}\0${p.text}`));
  const pages = pageItems.filter((p) => {
    if (!indexedText.has(`${p.archive}\0${p.url}\0${p.text}`)) return true;
    pageMap.delete(`${p._pk}\0${p._seq}`);
    return false;
  });

  // (в) BM25 over all candidates (indexed and page chunks), idf over the union
  const all = [...cands.values(), ...pages];
  const terms = new Set(tokens(vq.join(' ')));
  const bm = bm25(all.map(docOf), terms);
  const ranked = all.map((p, i) => ({ p, s: bm[i] })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s);

  // (г) vectors of the best 40 page chunks by BM25 (no index): a second embed call
  let cVecs = null;
  const pageTop = ranked.filter((x) => !cands.has(x.p.key)).slice(0, BM25_EMBED);
  if (qVecs && pageTop.length) {
    try {
      cVecs = (await embed(pageTop.map((x) => `${x.p.title}\n${x.p.text}`), signal)).map((v) => unit(v));
      cancelled(signal);
    } catch (e) {
      if (signal && signal.aborted) throw e;
      warnings.push('no-embeddings');
    }
  }

  // vector places: indexed chunks by cosine, the best page chunks by cosine; none of them when vectors are missing
  const vecList = [];
  if (qVecs) {
    for (const [key, cos] of idxCos) vecList.push({ key, cos });
    if (cVecs) {
      pageTop.forEach((x, j) => {
        if (!cVecs[j]) return;
        const cos = Math.max(...qVecs.map((q) => dot(q, cVecs[j])));
        vecList.push({ key: x.p.key, cos });
      });
    }
  }
  vecList.sort((a, b) => b.cos - a.cos);
  const vecRank = new Map(vecList.map((v, r) => [v.key, r + 1]));
  const bmRank = new Map(ranked.map((x, r) => [x.p.key, r + 1]));
  const items = new Map(all.map((p) => [p.key, p]));
  // reciprocal rank fusion
  const score = new Map();
  for (const key of new Set([...vecRank.keys(), ...bmRank.keys()])) {
    const s = (vecRank.has(key) ? 1 / (RRF_K + vecRank.get(key)) : 0) + (bmRank.has(key) ? 1 / (RRF_K + bmRank.get(key)) : 0);
    if (s > 0) score.set(key, s);
  }
  const order = [...score.entries()].sort((a, b) => b[1] - a[1]);

  // best first, at most PER_PAGE chunks of one page while other pages have something, topK in all
  const selected = [];
  const perPage = new Map();
  // free places after the first pass go to more chunks of the same pages: a dose table is often cut into several chunks
  for (const limit of [PER_PAGE, Infinity]) {
    for (const [key, sc] of order) {
      if (selected.length >= topK) break;
      if (selected.some((x) => x.key === key)) continue;
      const p = { ...items.get(key), score: sc };
      const pk = `${p.archive}\0${p.url}`;
      const n = perPage.get(pk) || 0;
      if (n >= limit) continue;
      perPage.set(pk, n + 1);
      selected.push(p);
    }
  }

  // a neighbouring chunk joins a list that is cut across chunks
  const used = new Set(selected.map((p) => p.key));
  const neighbour = (p, d) => {
    if (p._ix) {
      const j = p._i + d;
      if (j < 0 || j >= p._ix.count) return null;
      const c = p._ix.chunk(j);
      return c.url === p.url ? indexPiece(p._ix, j, c) : null;
    }
    return pageMap.get(`${p._pk}\0${p._seq + d}`) || null;
  };
  for (const hit of selected) {
    const next = neighbour(hit, 1);
    if (next && !used.has(next.key) && endsWithItem(hit.text)) {
      const k = overlap(hit.text, next.text);
      const rest = next.text.slice(k);
      const joined = k ? hit.text + rest : `${hit.text}\n\n${rest}`;
      if (LIST_ITEM_LINE.test(rest.slice(0, 300)) && joined.length <= MAX_TEXT) {
        hit.text = joined;
        used.add(next.key);
      }
    }
    const prev = neighbour(hit, -1);
    if (prev && !used.has(prev.key) && LIST_ITEM.test(hit.text) && endsWithItem(prev.text)) {
      const k = overlap(prev.text, hit.text);
      const head = k ? prev.text.slice(0, prev.text.length - k) : `${prev.text}\n\n`;
      const joined = head + hit.text;
      if (joined.length <= MAX_TEXT) {
        hit.text = joined;
        used.add(prev.key);
      }
    }
  }

  const hits = selected.map(({ archive, archiveTitle, title, heading, url, ns, kind, page, score: s, text }) => ({
    archive, archiveTitle, title, heading, url, ns, kind, page, score: s, text,
  }));
  return { hits, warnings: [...new Set(warnings)] };
}

module.exports = { search, tokens, bm25, overlap };
