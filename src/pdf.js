// Text of a PDF from an archive, page by page. The file is untrusted input: parsed with pdf.js without scripts or font loading,
// under size, page and time limits. Never throws; returns {pages: [{n, text}], total} or {error}.
const MAX_BYTES = 120 * 1024 * 1024;
const MAX_PAGES = 2000;
const TIMEOUT_MS = 10 * 60 * 1000;

let pdfjs = null;
async function lib() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

async function extractPdfPages(data, { maxPages = MAX_PAGES } = {}) {
  if (!data || !data.length) return { error: 'empty file' };
  if (data.length > MAX_BYTES) return { error: 'PDF is too large' };
  if (!Buffer.from(data.subarray(0, 8)).toString('latin1').startsWith('%PDF')) return { error: 'not a PDF' };
  let task;
  try {
    const pdf = await lib();
    task = pdf.getDocument({ data: new Uint8Array(data), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 });
    const work = (async () => {
      const doc = await task.promise;
      const last = Math.min(doc.numPages, maxPages);
      const pages = [];
      for (let n = 1; n <= last; n += 1) {
        const page = await doc.getPage(n);
        const content = await page.getTextContent();
        let text = '';
        for (const it of content.items) {
          if (typeof it.str !== 'string') continue;
          text += it.str;
          text += it.hasEOL ? '\n' : (it.str && !/\s$/.test(it.str) ? ' ' : '');
        }
        page.cleanup();
        text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
        if (text) pages.push({ n, text });
      }
      return { pages, total: doc.numPages };
    })();
    let timer = null;
    const limit = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('took too long')), TIMEOUT_MS); });
    let out;
    try {
      out = await Promise.race([work, limit]);
    } finally {
      clearTimeout(timer); // a pending 10-minute timer would keep the process alive after the PDF is read
    }
    if (!out.pages.length) return { error: 'no text layer (a scan)', total: out.total };
    return out;
  } catch (e) {
    return { error: String((e && e.message) || e).slice(0, 160) };
  } finally {
    try { if (task) await task.destroy(); } catch { /* already closed */ }
  }
}

module.exports = { extractPdfPages };
