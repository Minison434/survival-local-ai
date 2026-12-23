// How a question becomes a prompt: numbered sources from the library, strict rules about safety and honesty.

const SYSTEM = `You are an offline survival assistant. There is no internet. You answer from the numbered SOURCES taken from the local library.
Rules:
- Use only the SOURCES for facts. Cite them like [1] or [2][3] right after the statement they support. Never invent a citation.
- If the SOURCES do not answer the question, say so plainly. You may add well-known general safety advice, but mark it "not from the library".
- Answer in the language of the question, step by step, short and practical. Put the most urgent or dangerous warning first.
- Medicine, poisoning, bleeding, burns, electricity, gas, fire, chemicals: give the safest steps, say when professional help or evacuation is needed, never give doses unless a source states them.
- Never say an unknown plant, mushroom, berry or animal is safe to eat or touch. For a photo: describe what you see, list what it could be, say how sure you are, and what to check before acting.
- Every number with a unit (dose, temperature, time, concentration, distance) must be copied from a SOURCE and followed by its citation in the same sentence.
- Never claim to be a doctor or a rescuer. Do not repeat or ask for passwords, keys or personal data.`;

const MAX_SOURCE_CHARS = 2600;

/** The text of a hit as the model gets it. */
function sourceText(hit) {
  return hit.text.slice(0, MAX_SOURCE_CHARS);
}

/** Marks of the citations like [1] or [2][3] that the answer really uses and that exist: sorted unique numbers. */
function citedNumbers(answer, count) {
  const used = new Set();
  for (const m of String(answer).matchAll(/\[(\d{1,2})\]/g)) {
    const n = Number(m[1]);
    if (n >= 1 && n <= count) used.add(n);
  }
  return [...used].sort((a, b) => a - b);
}

/** SOURCES block for the hits (each {title, archiveTitle, heading, text, page}). */
function sourcesBlock(hits) {
  return hits.map((h, i) => {
    const where = [h.archiveTitle, h.title, h.heading, h.page ? `page ${h.page}` : ''].filter(Boolean).join(' > ');
    return `[${i + 1}] ${where}\n${sourceText(h)}`;
  }).join('\n\n');
}

/**
 * Chat messages for the model. [history] is [{role, content}] of earlier turns (plain text, no sources).
 * [photo] is the description of an attached photo, if any.
 */
function buildMessages({ question, hits, history = [], photo = '' }) {
  const parts = [];
  if (photo) parts.push(`The person attached a photo. What the vision model sees in it:\n${photo}`);
  parts.push(hits.length ? `SOURCES:\n\n${sourcesBlock(hits)}` : 'SOURCES: (nothing relevant was found in the library)');
  parts.push(`QUESTION: ${question}`);
  return [
    { role: 'system', content: SYSTEM },
    ...history.slice(-6),
    { role: 'user', content: parts.join('\n\n') },
  ];
}

/** Keeps only hits worth showing: close enough to the best one and above a floor. */
function pickHits(hits, { floor = 0.3, within = 0.2, max = 8 } = {}) {
  if (!hits.length) return [];
  const best = hits[0].score;
  return hits.filter((h) => h.score >= floor && h.score >= best - within).slice(0, max);
}

module.exports = { SYSTEM, MAX_SOURCE_CHARS, sourceText, citedNumbers, sourcesBlock, buildMessages, pickHits };
