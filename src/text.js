// HTML to plain text and text to chunks for the search index. No dependencies.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '-', mdash: '-', hellip: '...', deg: '°', times: '×', frac12: '1/2', frac14: '1/4', plusmn: '±', micro: 'µ', ohm: 'Ω', rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', copy: '(c)', reg: '(r)', trade: '(tm)', bull: '•', middot: '·', laquo: '«', raquo: '»' };

function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : ' ';
    }
    return Object.prototype.hasOwnProperty.call(ENTITIES, e.toLowerCase()) ? ENTITIES[e.toLowerCase()] : m;
  });
}

/** The page title from <title> or the first <h1>, or ''. */
function htmlTitle(html) {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  return m ? decodeEntities(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
}

/**
 * Readable text of an HTML page: scripts, styles, menus and pictures dropped; headings become "# ..." lines,
 * list items "- ...", paragraphs are separated by a blank line.
 */
function htmlToText(html) {
  let s = String(html);
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(script|style|svg|noscript|head|nav|footer|form|button|select|template|iframe|video|audio)\b[\s\S]*?<\/\1>/gi, ' ');
  s = s.replace(/<h([1-6])[^>]*>/gi, (m, n) => `\n\n${'#'.repeat(Number(n))} `);
  s = s.replace(/<\/h[1-6]>/gi, '\n\n');
  s = s.replace(/<li[^>]*>/gi, '\n- ');
  s = s.replace(/<(br|hr)\b[^>]*>/gi, '\n');
  s = s.replace(/<\/(p|div|section|article|tr|table|ul|ol|blockquote|pre|dl|dt|dd|figure|figcaption|caption|main|aside)>/gi, '\n\n');
  s = s.replace(/<\/(td|th)>/gi, ' | ');
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  s = s.replace(/[ \t\f\v ]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n');
  return s.trim();
}

function splitSentences(p) {
  return p.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g) || [p];
}

/**
 * Cuts text into chunks of about [size] characters (never mid-paragraph unless one paragraph is longer),
 * with [overlap] characters carried over. Each chunk is {text, heading}: the last heading seen before it.
 */
function chunkText(text, { size = 1000, overlap = 150 } = {}) {
  const chunks = [];
  let heading = '';
  let buf = '';
  let bufHeading = '';
  const flush = () => {
    const t = buf.trim();
    if (t.length >= 40) chunks.push({ text: t, heading: bufHeading });
    buf = overlap > 0 && t.length > overlap ? t.slice(-overlap).replace(/^\S*\s/, '') : '';
    bufHeading = heading;
  };
  for (const para of text.split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    const h = p.match(/^#{1,6}\s+(.*)$/);
    if (h) heading = h[1].trim();
    const pieces = p.length > size ? splitSentences(p) : [p];
    for (const piece of pieces) {
      if (!buf) bufHeading = heading;
      if (buf && buf.length + piece.length + 2 > size) flush();
      buf += (buf ? '\n\n' : '') + piece.trim();
      while (buf.length > size * 1.5) { // a single huge unbroken piece
        const cut = buf.slice(0, size);
        chunks.push({ text: cut.trim(), heading: bufHeading });
        buf = buf.slice(size - overlap);
      }
    }
  }
  flush();
  return chunks;
}

module.exports = { decodeEntities, htmlTitle, htmlToText, chunkText };
