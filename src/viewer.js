// Safe display of an archive page: a strict allow-list of tags and attributes (no scripts, styles, forms, frames, event handlers,
// javascript: links). Pictures and links are rewritten through callbacks, so the page can only show archive content.
const { decodeEntities } = require('./text');

const TAGS = new Set(['p', 'br', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'b', 'strong', 'i', 'em', 'u', 'sub', 'sup',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption', 'blockquote', 'pre', 'code', 'div', 'span', 'section', 'article',
  'figure', 'figcaption', 'dl', 'dt', 'dd', 'img', 'a', 'small', 'abbr', 'cite', 'mark']);
const VOID = new Set(['br', 'hr', 'img']);
const DROP_WITH_CONTENT = /<(script|style|svg|noscript|head|nav|footer|form|button|select|textarea|template|iframe|object|embed|video|audio|canvas|math)\b[\s\S]*?<\/\1\s*>/gi;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function attr(tagText, name) {
  const m = tagText.match(new RegExp(`[\\s/]${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
}

/**
 * Returns safe HTML. [resolveImage](src) -> a URL to show (or null to drop the picture);
 * [resolveLink](href) -> an internal path to open in the viewer (or null: shown as plain text).
 */
function sanitizeArticle(html, { resolveImage = () => null, resolveLink = () => null } = {}) {
  let s = String(html).replace(/<!--[\s\S]*?-->/g, '').replace(DROP_WITH_CONTENT, ' ');
  const body = s.match(/<body[^>]*>([\s\S]*)<\/body\s*>/i);
  if (body) s = body[1];
  const out = [];
  const open = []; // names of <a> and other tags we opened, to close them
  let last = 0;
  const re = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>/g;
  let m;
  while ((m = re.exec(s))) {
    out.push(s.slice(last, m.index).replace(/</g, '&lt;'));
    last = re.lastIndex;
    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    if (!TAGS.has(name)) continue;
    if (closing) {
      const at = open.lastIndexOf(name);
      if (at >= 0) {
        while (open.length > at) out.push(`</${open.pop()}>`);
      }
      continue;
    }
    if (name === 'img') {
      const src = attr(m[3], 'src');
      const shown = src ? resolveImage(src) : null;
      if (shown) out.push(`<img src="${esc(shown)}" alt="${esc(attr(m[3], 'alt') || '')}" loading="lazy">`);
      continue;
    }
    if (name === 'a') {
      const href = attr(m[3], 'href');
      const path = href ? resolveLink(href) : null;
      out.push(path ? `<a href="#" data-kb="${esc(path)}">` : '<a>');
      open.push('a');
      continue;
    }
    if (VOID.has(name)) { out.push(`<${name}>`); continue; }
    const extra = (name === 'td' || name === 'th')
      ? ['colspan', 'rowspan'].map((k) => (/^\d{1,3}$/.test(attr(m[3], k) || '') ? ` ${k}="${attr(m[3], k)}"` : '')).join('')
      : '';
    out.push(`<${name}${extra}>`);
    open.push(name);
  }
  out.push(s.slice(last).replace(/</g, '&lt;'));
  while (open.length) out.push(`</${open.pop()}>`);
  return out.join('').replace(/\s{3,}/g, '\n\n');
}

/** Sources of the first [limit] useful pictures of a page, for comparing with a photo. */
function pictureSources(html, limit = 4) {
  const found = [];
  for (const m of String(html).matchAll(/<img\b[^>]*>/gi)) {
    const src = attr(m[0], 'src');
    if (!src || /\.(svg|gif)(\?|$)/i.test(src) || /icon|logo|badge|flag|avatar|sprite|button|spacer/i.test(src)) continue;
    if (!found.includes(src)) found.push(src);
    if (found.length >= limit) break;
  }
  return found;
}

module.exports = { sanitizeArticle, pictureSources };
