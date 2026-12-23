// Checks the numbers of an answer against the SOURCES by code only (no second model).
// Nothing the code cannot confirm is called verified: it is 'unverified' (not verified) or 'missing'/'uncited'.
const { parseQuantities, UNITS } = require('./quantities');

/** Dims whose numbers must carry a citation in the same sentence. */
const UNCITED_DIMS = new Set(['mass', 'volume', 'drop', 'tablet', 'capsule', 'cup', 'glass', 'spoon', 'sachet', 'iu', 'times', 'conc', 'time', 'temp']);
const RANK = { mismatch: 0, unverified: 1, ok: 2 };
const RANK_NAME = ['mismatch', 'unverified', 'ok'];

const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
const norm = (x) => String(x).replace(/\s+/g, '').toLowerCase();

/** Citation numbers [n] in the answer: [1,2] and [1-3] become [1][2]..., numbers outside 1..count are removed. */
function cleanRefs(text, count) {
  let s = String(text ?? '').replace(/\[(\d[\d,\s–-]*)\]/g, (m, inner) => {
    const nums = [];
    for (const part of inner.split(',')) {
      const t = part.trim();
      const r = t.match(/^(\d+)\s*[–-]\s*(\d+)$/);
      if (r) {
        const a = Number(r[1]);
        const b = Number(r[2]);
        if (a <= b && b - a <= 50) for (let k = a; k <= b; k += 1) nums.push(k);
      } else if (/^\d+$/.test(t)) nums.push(Number(t));
    }
    const valid = nums.filter((n) => n >= 1 && n <= count).map((n) => `[${n}]`).join('');
    return valid || ' ';
  });
  s = s.replace(/([^\s]) {2,}(?=\S)/g, '$1 ');
  s = s.replace(/[ \t]+([.,;:!?)])/g, '$1');
  return s;
}

/** Sentences of the text: by lines, inside a line by [.!?…] before an uppercase letter; refs right after the mark belong to the sentence before. */
function splitSentences(text) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const re = /([.!?…]+)((?:\s*\[\d+\])*)\s+(?=\p{Lu})/gu;
    let start = 0;
    let m;
    while ((m = re.exec(t))) {
      const endIdx = m.index + m[1].length + m[2].length;
      const before = t.slice(start, m.index).trim();
      if (m[1] === '.' && /^[#>*_\s-]*\d{1,2}$/.test(before)) continue; // "1. Boil ..." list marker
      out.push(t.slice(start, endIdx));
      start = m.index + m[0].length;
    }
    out.push(t.slice(start));
  }
  return out.map((x) => x.trim()).filter(Boolean);
}

// "### 1. Title", "**2)** text": the number of a heading or a list item is not a number of the answer
const MARKER = /^[#>*_\s-]*\d{1,2}[.)](?=[\s*_])[*_]*\s*/;

/** Value in the base unit of the dim (C for temperature, before per-division). */
function toBase(v, unit) {
  if (unit === 'F') return ((v - 32) * 5) / 9;
  return v * (UNITS[unit] ? UNITS[unit].factor : 1);
}
const perFactor = (per) => per.reduce((acc, p) => acc * (UNITS[p.unit] ? UNITS[p.unit].factor : 1), 1);
const perKey = (per) => per.map((p) => p.dim).sort().join(',');
const sameList = (a, b) => a.length === b.length && a.every((v, i) => near(v, b[i]));

/** Compares one value pair: 'ok' | 'unverified' | 'mismatch'. */
function pairRel(v1, u1, v2, u2, pf) {
  if (u1 === 'deg' || u2 === 'deg') {
    if (u1 === 'deg' && u2 === 'deg') return v1 === v2 ? 'ok' : 'mismatch';
    return v1 === v2 ? 'unverified' : 'mismatch';
  }
  if (u1 === u2) return near(v1, v2) ? 'ok' : 'mismatch';
  const b1 = toBase(v1, u1) / pf;
  const b2 = toBase(v2, u2) / pf;
  if (UNITS[u1].dim === 'temp') return Math.abs(b1 - b2) <= 0.6 ? 'ok' : 'mismatch';
  const denom = Math.max(Math.abs(b1), Math.abs(b2));
  if (denom === 0) return 'ok';
  const rel = Math.abs(b1 - b2) / denom;
  if (rel <= 0.01) return 'ok';
  if (rel <= 0.1) return 'unverified';
  return 'mismatch';
}

/** Per-units must match: one side only -> unverified (if the numbers are the same), different per -> mismatch. */
function perCheck(a, s) {
  if (!a.per.length && !s.per.length) return null;
  if (!a.per.length || !s.per.length) return sameList(a.values, s.values) ? 'unverified' : 'mismatch';
  if (perKey(a.per) !== perKey(s.per)) return 'mismatch';
  if (!near(perFactor(a.per), perFactor(s.per))) return 'mismatch';
  return null;
}

/** Relation of an answer quantity [a] to one source quantity [s] of the same dim: 'ok' | 'unverified' | 'mismatch'. */
function relate(a, s) {
  const pc = perCheck(a, s);
  if (pc) return pc;
  const pf = perFactor(a.per);
  const A = a.values;
  const S = s.values;
  if (A.length === 1 && S.length === 1) return pairRel(A[0], a.unit, S[0], s.unit, pf);
  if (A.length === 1) {
    // a single value equal to an end of a source range is only unverified
    const rs = S.map((v) => pairRel(A[0], a.unit, v, s.unit, pf));
    return rs.some((r) => r !== 'mismatch') ? 'unverified' : 'mismatch';
  }
  if (S.length === 1) return 'mismatch';
  const o1 = Math.min(RANK[pairRel(A[0], a.unit, S[0], s.unit, pf)], RANK[pairRel(A[1], a.unit, S[1], s.unit, pf)]);
  const o2 = Math.min(RANK[pairRel(A[0], a.unit, S[1], s.unit, pf)], RANK[pairRel(A[1], a.unit, S[0], s.unit, pf)]);
  return RANK_NAME[Math.max(o1, o2)];
}

/**
 * Verdict for one answer quantity: 'ok' | 'unverified' | 'missing'.
 * srcQtys: quantities of the sources cited in this sentence; srcBare: their bare numbers.
 */
function judgeQty(a, srcQtys, srcBare, srcUnparsedDims = []) {
  const exact = srcQtys.some((s) => s.dim === a.dim && norm(s.raw) === norm(a.raw));
  if (a.ambiguous) return exact ? 'ok' : 'unverified';
  let best = 'missing';
  let sameDim = false;
  for (const s of srcQtys) {
    if (s.dim !== a.dim) continue;
    sameDim = true;
    let r = relate(a, s);
    if (r === 'ok' && s.ambiguous) r = 'unverified';
    if (r === 'ok') return 'ok';
    if (r === 'unverified') best = 'unverified';
  }
  if (a.values.length === 2) {
    // both ends of an answer range are in the sources separately
    const endOk = (e) => srcQtys.some((s) => s.dim === a.dim && relate({ ...a, values: [e] }, s) === 'ok');
    if (endOk(a.values[0]) && endOk(a.values[1])) return 'ok';
  }
  if (best === 'unverified') return 'unverified';
  // The source has a number we cannot read exactly (hundred, twenty-five) of this dim: no 'missing' claim.
  if (srcUnparsedDims.includes(a.dim)) return 'unverified';
  if (sameDim) return 'missing';
  if (a.values.some((v) => srcBare.some((b) => near(b, v)))) return 'unverified';
  return 'missing';
}

/**
 * verifyAnswer({answer, sources}) -> {text, problems}. sources[i] is the text of source i+1.
 * problems: [{kind: 'missing'|'uncited'|'unverified', quantity, refs, sentence}].
 */
function verifyAnswer({ answer, sources } = {}) {
  const src = (sources || []).map((x) => String(x ?? ''));
  const text = cleanRefs(answer, src.length);
  const parsedSrc = src.map((t) => parseQuantities(t));
  const problems = [];
  for (const sentence of splitSentences(text)) {
    const refs = [...new Set([...sentence.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1])))].sort((x, y) => x - y);
    const { quantities, bare, unparsed } = parseQuantities(sentence.replace(MARKER, ''));
    // Unparsed number words (hundred, twenty-five, 五百) with a unit: never silently passed.
    const unparsedKind = (u) => (!refs.length && UNCITED_DIMS.has(u.dim) ? 'uncited' : 'unverified');
    if (!refs.length) {
      for (const q of quantities) {
        problems.push({ kind: UNCITED_DIMS.has(q.dim) ? 'uncited' : 'unverified', quantity: q.raw, refs: [], sentence });
      }
      for (const u of unparsed) problems.push({ kind: unparsedKind(u), quantity: u.raw, refs: [], sentence });
      for (const b of bare) problems.push({ kind: 'unverified', quantity: b.raw, refs: [], sentence });
      continue;
    }
    const cited = refs.map((n) => parsedSrc[n - 1]).filter(Boolean);
    const srcQtys = cited.flatMap((p) => p.quantities);
    const srcBare = cited.flatMap((p) => p.bare);
    const srcUnparsedDims = cited.flatMap((p) => p.unparsed.map((u) => u.dim));
    for (const q of quantities) {
      const verdict = judgeQty(q, srcQtys, srcBare.map((b) => b.value), srcUnparsedDims);
      if (verdict !== 'ok') problems.push({ kind: verdict === 'missing' ? 'missing' : 'unverified', quantity: q.raw, refs, sentence });
    }
    for (const u of unparsed) problems.push({ kind: 'unverified', quantity: u.raw, refs, sentence });
    // A bare number is confirmed only by the same number followed by the same word (or no word on both sides).
    for (const b of bare) {
      if (!srcBare.some((x) => near(x.value, b.value) && x.word === b.word)) problems.push({ kind: 'unverified', quantity: b.raw, refs, sentence });
    }
  }
  return { text, problems };
}

/** Lines for the window: {title, lines}; at most 12 lines and «и ещё N»; duplicates removed; order missing, uncited, unverified. */
function reportLines(problems, lang = 'en') {
  const ru = lang === 'ru';
  const order = { missing: 0, uncited: 1, unverified: 2 };
  const sorted = [...(problems || [])].sort((a, b) => order[a.kind] - order[b.kind]);
  const lines = [];
  const seen = new Set();
  for (const p of sorted) {
    const refs = (p.refs || []).map((n) => `[${n}]`).join('');
    let line;
    if (p.kind === 'missing') line = ru ? `«${p.quantity}» — нет в источнике ${refs}`.trim() : `«${p.quantity}» — not in source ${refs}`.trim();
    else if (p.kind === 'uncited') line = ru ? `«${p.quantity}» — без ссылки на источник` : `«${p.quantity}» — no source cited`;
    else line = ru ? `«${p.quantity}» — не проверено` : `«${p.quantity}» — not verified`;
    if (seen.has(line)) continue;
    seen.add(line);
    lines.push(line);
  }
  const shown = lines.slice(0, 12);
  if (lines.length > 12) shown.push(ru ? `и ещё ${lines.length - 12}` : `and ${lines.length - 12} more`);
  return { title: ru ? 'Проверка ответа' : 'Answer check', lines: shown };
}

/** English prompt for one repeat of the answer: exact list of missing and uncited numbers. */
function fixPrompt(problems) {
  const list = (problems || [])
    .filter((p) => p.kind === 'missing' || p.kind === 'uncited')
    .map((p) => (p.kind === 'missing'
      ? `- "${p.quantity}" in the sentence "${p.sentence}": the cited SOURCES [${p.refs.join('], [')}] do not contain this number and unit.`
      : `- "${p.quantity}" in the sentence "${p.sentence}": no SOURCE is cited for it.`));
  return [
    'Your previous answer has problems with numbers and citations:',
    ...list,
    '',
    'Rewrite the whole answer in the same language as before. Take numbers and units only from the SOURCES the sentence cites, and put [n] after every number with a unit. If a number is not in the SOURCES, remove that number and say that the SOURCES do not give it. Do not invent anything.',
  ].join('\n');
}

module.exports = { verifyAnswer, cleanRefs, splitSentences, reportLines, fixPrompt, UNCITED_DIMS };
