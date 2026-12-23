// One question end to end: photo description (if any) -> rewrite the question -> search the library -> answer with the model, streamed.
const { buildMessages, citedNumbers } = require('./answer');
const { rewriteQuery } = require('./query');
const { search } = require('./search');
const verify = require('./verify');
const { wildWarning } = require('./safety');
const { sourceText } = require('./answer');

const VISION_PROMPT = `Describe this photo for a survival reference search. Say what is in it (plants, mushrooms, animals, injuries, tools, machines, parts, labels, text), colours, shapes, condition.
Then, on a last line starting with KEYWORDS:, give 4 to 8 English search keywords.`;

/**
 * [getLibrary]() -> loaded archive indexes. [getUnindexed]() -> [{archive, title}] archives read on the spot.
 * [zimFor](archive) -> Zim. [backend] = {embed(texts, signal), chat({role, messages, options, think, signal}, {onToken})}.
 * [getSettings]() -> {topK, num_ctx}. [extractPdf](buffer) -> {pages} or {error}.
 */
function createEngine({ getLibrary, getUnindexed = () => [], zimFor, backend, getSettings, extractPdf }) {
  let history = [];

  /** Throws when the user cancelled; the caller reports 'Cancelled'. */
  const checkCancel = (signal) => { if (signal && signal.aborted) throw new Error('Cancelled'); };

  /** Looks at a photo with the vision model: {description, keywords}. */
  async function describePhoto(imageBase64, signal) {
    const s = getSettings();
    const out = await backend.chat({
      role: 'vision',
      messages: [{ role: 'user', content: VISION_PROMPT, images: [imageBase64] }],
      options: { num_ctx: s.num_ctx, temperature: 0.2, num_predict: 500 },
      think: false,
      signal,
    });
    checkCancel(signal);
    const text = out.content.trim();
    const kw = text.match(/KEYWORDS:\s*(.+)$/im);
    return { description: text.replace(/KEYWORDS:.*$/im, '').trim(), keywords: kw ? kw[1].trim() : '' };
  }

  /**
   * ask({question, image}, emit, signal). Events: {type:'status', stage:'query'|'search'|'answer'|'checking'|'fixing'}, {type:'photo', description, keywords},
   * {type:'warning', text} (before the answer), {type:'sources', hits}, {type:'token', content, thinking}, {type:'model', backend, model} (just before done),
   * {type:'done', content, cited, problems, check, notes, warning, warnings, noLibrary}, {type:'error', message}.
   */
  async function ask({ question, image = '' }, emit, signal) {
    const s = getSettings();
    const q = String(question || '').trim();
    if (!q && !image) return emit({ type: 'error', message: 'Empty question' });
    const lang = /\p{Script=Cyrillic}/u.test(q) ? 'ru' : 'en';
    try {
      checkCancel(signal);
      let photo = '';
      let keywords = '';
      let query = q;
      if (image) {
        const seen = await describePhoto(image, signal);
        photo = seen.description;
        keywords = seen.keywords;
        query = `${q} ${seen.keywords}`.trim() || seen.description.slice(0, 300);
        emit({ type: 'photo', description: seen.description, keywords: seen.keywords });
      }
      const libs = getLibrary();
      const unindexed = getUnindexed();
      let hits = [];
      let warnings = [];
      let queries = [];
      if (libs.length || unindexed.length) {
        emit({ type: 'status', stage: 'query' });
        const rw = await rewriteQuery({ backend, question: query, history, num_ctx: s.num_ctx, signal });
        checkCancel(signal);
        queries = rw.queries || [];
        emit({ type: 'status', stage: 'search' });
        const found = await search({
          question: query,
          queries,
          titles: rw.titles,
          indexes: libs,
          unindexed,
          zimFor,
          embed: (texts, sig) => backend.embed(texts, sig),
          topK: s.topK,
          extractPdf,
          signal,
        });
        checkCancel(signal);
        hits = found.hits;
        warnings = found.warnings;
      }
      const warning = wildWarning({ question: q, queries, keywords, description: photo, hasImage: !!image, lang });
      if (warning) emit({ type: 'warning', text: warning });
      emit({ type: 'sources', hits: hits.map(({ archive, archiveTitle, title, heading, url, ns, kind, page, score, text }) => ({ archive, archiveTitle, title, heading, url, ns, kind, page, score, snippet: text.slice(0, 280) })) });
      emit({ type: 'status', stage: 'answer' });
      const messages = buildMessages({ question: q || 'What is this and what should I do?', hits, history, photo });
      const options = { num_ctx: s.num_ctx, temperature: 0.2 };
      let out = await backend.chat(
        { role: 'chat', messages, options, think: false, signal },
        { onToken: (p) => emit({ type: 'token', ...p }) },
      );
      checkCancel(signal);

      emit({ type: 'status', stage: 'checking' });
      const sourceTexts = hits.map((h) => `${h.title}\n${h.heading}\n${sourceText(h)}`);
      const notes = [];
      let res = null;
      try {
        res = verify.verifyAnswer({ answer: out.content, sources: sourceTexts });
      } catch (e) {
        notes.push('numbers'); // the answer goes out without its check
      }
      const hard = (r) => r.problems.filter((p) => p.kind === 'missing' || p.kind === 'uncited').length;
      if (res && hard(res) > 0) {
        emit({ type: 'status', stage: 'fixing' });
        try {
          const reply = await backend.chat(
            {
              role: 'chat',
              messages: [...messages, { role: 'assistant', content: out.content }, { role: 'user', content: verify.fixPrompt(res.problems) }],
              options,
              think: false,
              signal,
            },
          );
          const text = String(reply.content || '');
          const again = verify.verifyAnswer({ answer: text, sources: sourceTexts });
          const accepted = text.trim() !== ''
            && reply.finish !== 'length'
            && text.length >= out.content.length / 2
            && hard(again) < hard(res)
            && (!/\[\d+\]/.test(out.content) || /\[\d+\]/.test(text));
          if (accepted) {
            out = reply;
            res = again;
          }
        } catch (e) {
          // a failed or cancelled repeat keeps the first answer and its problems
        }
      }
      const content = res ? res.text : out.content;
      const problems = res ? res.problems : [];
      history = [...history, { role: 'user', content: q || '(photo)' }, { role: 'assistant', content }].slice(-12);
      emit({ type: 'model', backend: out.backend, model: out.model });
      const noteText = {
        ru: { numbers: 'числа в ответе не проверены', nosearch: 'поиск по смыслу недоступен, искал только по словам', archive: 'архив X прочитать не удалось', length: 'ответ обрезан по длине, возможно пропущены шаги' },
        en: { numbers: 'numbers in the answer were not checked', nosearch: 'search by meaning is unavailable, searched by words only', archive: 'could not read archive X', length: 'the answer was cut off by length, some steps may be missing' },
      }[lang];
      const outNotes = [];
      if (warnings.includes('no-embeddings')) outNotes.push(noteText.nosearch);
      for (const w of warnings) {
        if (w.startsWith('archive-error:')) outNotes.push(noteText.archive.replace('X', w.slice('archive-error:'.length)));
      }
      if (out.finish === 'length') outNotes.push(noteText.length);
      if (notes.length) outNotes.push(noteText.numbers);
      emit({
        type: 'done',
        content,
        cited: citedNumbers(content, hits.length),
        problems,
        check: problems.length && res ? verify.reportLines(problems, lang) : null,
        notes: outNotes,
        warning,
        warnings,
        noLibrary: libs.length === 0 && unindexed.length === 0,
      });
    } catch (e) {
      emit({ type: 'error', message: signal && signal.aborted ? 'Cancelled' : String((e && e.message) || e) });
    }
  }

  return { ask, describePhoto, reset: () => { history = []; } };
}

module.exports = { createEngine, VISION_PROMPT };
