// The archives on disk: what is installed and indexed, and safe access to their pages and pictures.
const fs = require('fs');
const path = require('path');
const { Zim } = require('../zim');
const { slug } = require('../store');
const { htmlTitle } = require('../text');
const { sanitizeArticle, pictureSources } = require('../viewer');

const MAX_IMAGE = 20 * 1024 * 1024;

const kbUrl = (archive, ns, url) => `kb://a/${encodeURIComponent(archive)}/${ns}/${url.split('/').map(encodeURIComponent).join('/')}`;

/** {archive, ns, url} from a kb:// address, or null. */
function parseKbUrl(href) {
  try {
    const u = new URL(href);
    if (u.protocol !== 'kb:' || u.hostname !== 'a') return null;
    const parts = u.pathname.split('/').slice(1).map(decodeURIComponent);
    const [archive, ns, ...rest] = parts;
    if (!archive || !ns || ns.length !== 1 || !rest.length) return null;
    return { archive, ns, url: rest.join('/') };
  } catch {
    return null;
  }
}

function createArchives({ zimDir, indexDir }) {
  const open = new Map(); // slug -> Zim
  let files = null;

  function scan() {
    files = new Map();
    let names = [];
    try { names = fs.readdirSync(zimDir).filter((f) => f.endsWith('.zim')); } catch { /* no archives yet */ }
    for (const f of names) files.set(slug(f), path.join(zimDir, f));
  }

  function zim(archive) {
    if (!files) scan();
    if (open.has(archive)) return open.get(archive);
    let file = files.get(archive);
    if (!file) { scan(); file = files.get(archive); }
    if (!file) return null;
    const z = new Zim(file);
    open.set(archive, z);
    return z;
  }

  /** Installed archives with their index state: [{archive, file, sizeMb, title, chunks, indexed, partial}]. */
  function list() {
    scan();
    const out = [];
    for (const [archive, file] of files) {
      let meta = null;
      try { meta = JSON.parse(fs.readFileSync(path.join(indexDir, archive, 'meta.json'), 'utf8')); } catch { /* not indexed */ }
      let complete = true;
      try { complete = fs.statSync(file).size > 0; } catch { complete = false; }
      out.push({
        archive,
        file: path.basename(file),
        sizeMb: Math.round(fs.statSync(file).size / 1048576),
        title: meta?.title || path.basename(file).replace(/_\d{4}-\d{2}.*$/, ''),
        chunks: meta?.chunks || 0,
        indexed: Boolean(meta?.done),
        partial: Boolean(meta && !meta.done && meta.chunks),
        skipped: meta?.skipped || {},
        usable: complete,
      });
    }
    return out.sort((a, b) => a.sizeMb - b.sizeMb);
  }

  function entryOf(archive, ns, url) {
    const z = zim(archive);
    if (!z) return null;
    return z.find(ns, url);
  }

  /** A page entry: by namespace and url, else by path (old archives keep their pages in namespace A). */
  function pageEntry(archive, ns, url) {
    const z = zim(archive);
    if (!z) return null;
    return z.find(ns, url) || z.findPath(url);
  }

  /** Installed archives without a ready index: [{archive, title}] (title from the archive's Title, else the file name). */
  function unindexed() {
    return list().filter((x) => !x.indexed).map((x) => {
      let title = '';
      try { title = zim(x.archive)?.meta('Title') || ''; } catch { /* unreadable: the file name will do */ }
      return { archive: x.archive, title: title || x.file };
    });
  }

  /** {title, kind:'html', html} (safe), {title, kind:'pdf'}, or null. */
  function article(archive, url, ns = 'C') {
    const z = zim(archive);
    const e = z && pageEntry(archive, ns, url);
    if (!e) return null;
    const mime = e.mime.split(';')[0];
    if (mime === 'application/pdf') return { title: e.title, kind: 'pdf', url: e.url };
    if (mime !== 'text/html') return null;
    const html = z.content(e).toString('utf8');
    const base = `http://x/${e.url}`;
    const local = (src) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//') || src.startsWith('#')) return null;
      try { return new URL(src, base).pathname; } catch { return null; }
    };
    const safe = sanitizeArticle(html, {
      resolveImage: (src) => {
        const p = local(src);
        const t = p && z.findPath(p);
        return t && t.mime.startsWith('image/') ? kbUrl(archive, t.ns, t.url) : null;
      },
      resolveLink: (href) => {
        const p = local(href.split('#')[0]);
        const t = p && z.findPath(p);
        return t && t.mime.startsWith('text/html') ? JSON.stringify({ a: archive, u: t.url, n: t.ns }) : null;
      },
    });
    return { title: htmlTitle(html) || e.title, kind: 'html', html: safe };
  }

  /** kb:// addresses of the first pictures of a page. */
  function pictures(archive, url, limit = 4) {
    const z = zim(archive);
    const e = z && pageEntry(archive, 'C', url);
    if (!e || !e.mime.startsWith('text/html')) return [];
    const out = [];
    for (const src of pictureSources(z.content(e).toString('utf8'), 12)) {
      if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) continue;
      let p;
      try { p = new URL(src, `http://x/${e.url}`).pathname; } catch { continue; }
      const t = z.findPath(p);
      if (t && t.mime.startsWith('image/')) out.push(kbUrl(archive, t.ns, t.url));
      if (out.length >= limit) break;
    }
    return out;
  }

  /** {mime, data} of a picture or PDF, or null. Only images and PDFs are ever served. */
  function resource(archive, ns, url) {
    const z = zim(archive);
    const e = z && entryOf(archive, ns, url);
    if (!e) return null;
    const mime = e.mime.split(';')[0];
    if (!mime.startsWith('image/') && mime !== 'application/pdf') return null;
    const data = z.content(e);
    if (data.length > (mime === 'application/pdf' ? 400 * 1024 * 1024 : MAX_IMAGE)) return null;
    return { mime, data };
  }

  function close() {
    for (const z of open.values()) z.close();
    open.clear();
  }

  return { list, zim, unindexed, article, pictures, resource, close };
}

module.exports = { createArchives, kbUrl, parseKbUrl };
