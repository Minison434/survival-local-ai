// Small, safe Markdown for model answers: everything is escaped first, then only bold, italic, code, lists, headings,
// paragraphs and the citations [1] are turned into tags. Works in the window and in Node (for tests).
(function (root) {
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function inline(s, cites) {
    let t = esc(s);
    t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
    t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    t = t.replace(/(^|[\s(])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
    t = t.replace(/\[(\d{1,2})\]/g, (m, n) => (cites && Number(n) >= 1 && Number(n) <= cites ? `<button type="button" class="cite" data-n="${n}">${n}</button>` : m));
    return t;
  }

  /** HTML for [text]; [cites] is the number of sources (citations outside 1..cites stay plain text). */
  function renderAnswer(text, cites = 0) {
    const out = [];
    let list = null; // 'ul' | 'ol'
    const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
    for (const raw of String(text).replace(/\r/g, '').split('\n')) {
      const line = raw.trimEnd();
      let m;
      if (!line.trim()) { close(); continue; }
      if ((m = line.match(/^\s*#{1,6}\s+(.*)$/))) { close(); out.push(`<h4>${inline(m[1], cites)}</h4>`); continue; }
      if ((m = line.match(/^\s*[-*•]\s+(.*)$/))) {
        if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; }
        out.push(`<li>${inline(m[1], cites)}</li>`);
        continue;
      }
      if ((m = line.match(/^\s*\d{1,2}[.)]\s+(.*)$/))) {
        if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; }
        out.push(`<li>${inline(m[1], cites)}</li>`);
        continue;
      }
      close();
      out.push(`<p>${inline(line, cites)}</p>`);
    }
    close();
    return out.join('');
  }

  const api = { renderAnswer, esc };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Markdown = api;
})(typeof window !== 'undefined' ? window : globalThis);
