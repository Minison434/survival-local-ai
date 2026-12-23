// Turns the question (in any language, with the recent talk) into English search queries and likely article titles.
// One model call. Any failure falls back to the question itself and guessed titles.

const REWRITE_SYSTEM = `You prepare a search of an offline encyclopedia of English articles for a question that may be in any language.
Reply with ONLY one JSON object and nothing else:
{"queries": ["2 or 3 short English search queries"], "titles": ["2 to 5 likely English article titles of the encyclopedia"]}
Use the recent messages only to understand what the question refers to.`;

const STOP_WORDS = new Set([
  // English
  'the', 'and', 'for', 'with', 'what', 'how', 'can', 'does', 'from', 'that', 'this', 'are', 'was', 'were', 'you', 'your', 'about',
  'into', 'when', 'where', 'which', 'who', 'why', 'its', 'not', 'use', 'make', 'have', 'has', 'get', 'need', 'should', 'would',
  'could', 'there', 'their', 'them', 'they', 'will', 'just', 'than', 'then', 'some', 'any', 'all', 'is', 'it', 'to', 'of', 'in', 'on',
  'do', 'my', 'me', 'if', 'or', 'be', 'at', 'by', 'an', 'as', 'so',
  // Russian
  'что', 'как', 'это', 'для', 'при', 'без', 'или', 'если', 'есть', 'когда', 'где', 'чем', 'какой', 'какие', 'какая', 'какое',
  'нужно', 'можно', 'надо', 'быть', 'мне', 'меня', 'мой', 'моя', 'моё', 'ты', 'вы', 'его', 'ее', 'её', 'они', 'так', 'уже',
  'очень', 'тоже', 'также', 'только', 'после', 'перед', 'над', 'под', 'про',
]);

const MAX_HISTORY = 4;
const MAX_HISTORY_CHARS = 300;
const TIMEOUT_MS = 60000;

/** The first balanced {...} in the text (string-aware), or null. */
function firstObject(s) {
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < s.length; i += 1) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
    } else if (c === '{') {
      depth += 1;
    } else if (c === '}') {
      depth -= 1;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

/** {ok:true, queries, titles} from the model's text, or null when it has no usable query. */
function parseRewrite(text) {
  const raw = firstObject(String(text || ''));
  if (!raw) return null;
  let obj;
  try { obj = JSON.parse(raw); } catch { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const clean = (arr, max, len) => (Array.isArray(arr) ? arr : [])
    .filter((x) => typeof x === 'string')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x) => x.slice(0, len))
    .slice(0, max);
  const queries = clean(obj.queries, 3, 200);
  if (!queries.length) return null;
  return { ok: true, queries, titles: clean(obj.titles, 5, 100) };
}

/** Guessed article titles from the words of the question: neighbouring pairs first, then single words; at most 6. */
function guessTitles(question) {
  const toks = String(question || '').match(/[\p{L}\p{N}]+/gu) || [];
  const sig = (w) => w.length >= 4 && !STOP_WORDS.has(w.toLowerCase());
  const out = [];
  for (let i = 0; i + 1 < toks.length; i += 1) {
    if (sig(toks[i]) && sig(toks[i + 1])) out.push(`${toks[i]} ${toks[i + 1]}`);
  }
  for (const t of toks) if (sig(t)) out.push(t);
  return [...new Set(out)].slice(0, 6);
}

/**
 * {backend, question, history=[], num_ctx, signal} -> {ok, queries, titles}. Throws only when the user cancelled.
 */
async function rewriteQuery({ backend, question, history = [], num_ctx, signal }) {
  const q = String(question || '').trim();
  const fallback = () => ({ ok: false, queries: q ? [q] : [], titles: guessTitles(q) });
  const recent = history.slice(-MAX_HISTORY)
    .map((m) => `${m.role}: ${String(m.content || '').slice(0, MAX_HISTORY_CHARS)}`)
    .join('\n');
  const messages = [
    { role: 'system', content: REWRITE_SYSTEM },
    { role: 'user', content: `${recent ? `Recent messages:\n${recent}\n\n` : ''}Question: ${q}` },
  ];
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const sig = signal ? AbortSignal.any([signal, timeout]) : timeout;
  try {
    const out = await backend.chat({
      role: 'chat',
      messages,
      options: { num_ctx, temperature: 0, num_predict: 300 },
      think: false,
      signal: sig,
    });
    return parseRewrite(out && out.content) || fallback();
  } catch (e) {
    if (signal && signal.aborted) throw e;
    return fallback();
  }
}

module.exports = { rewriteQuery, guessTitles, parseRewrite, firstObject, REWRITE_SYSTEM, STOP_WORDS };
