// Mini check of the search: 20 questions (10 ru, 10 en). A question hits when one of its expected English words or phrases
// is in the title, heading or text of one of the first 8 sources. Same pipeline as the app: rewrite -> search.
// Usage: npm run eval            (on the archives in kb/zim, or SLA_ZIM_DIR / SLA_INDEX_DIR / SLA_DATA_DIR)
//        npm run eval -- --no-model   (no query rewrite: the question itself and guessed titles)
const path = require('path');
const settingsStore = require('../src/settings');
const { createBackend } = require('../src/backend');
const { loadLibrary } = require('../src/store');
const { createArchives } = require('../src/main/archives');
const { extractPdfPages } = require('../src/pdf');
const { rewriteQuery, guessTitles } = require('../src/query');
const { search } = require('../src/search');

const SOURCES_CHECKED = 8;

const QUESTIONS = [
  { lang: 'ru', q: 'Как очистить воду кипячением?', expect: ['boiling', 'boil', 'purification', 'disinfection'] },
  { lang: 'en', q: 'How do I purify water when there is no tap water?', expect: ['water purification', 'purify water', 'boiling', 'disinfection', 'chlorination', 'filtration'] },
  { lang: 'ru', q: 'Как развести огонь без спичек?', expect: ['fire starting', 'fire-making', 'firemaking', 'tinder', 'bow drill', 'friction fire', 'ferro rod', 'flint'] },
  { lang: 'en', q: 'What kind of tinder catches a spark easily?', expect: ['tinder', 'char cloth', 'birch bark', 'dry grass', 'fire starting'] },
  { lang: 'ru', q: 'Как остановить сильное кровотечение?', expect: ['bleeding', 'tourniquet', 'hemostasis', 'haemorrhage', 'hemorrhage', 'pressure dressing'] },
  { lang: 'en', q: 'How is cardiopulmonary resuscitation performed?', expect: ['cardiopulmonary resuscitation', 'CPR', 'chest compressions', 'resuscitation'] },
  { lang: 'ru', q: 'Что делать при ожоге?', expect: ['burn', 'burns', 'cooling', 'cool water', 'dressing'] },
  { lang: 'en', q: 'What should be done for hypothermia?', expect: ['hypothermia', 'rewarming', 'body temperature'] },
  { lang: 'ru', q: 'Как сушить продукты, чтобы они не испортились?', expect: ['drying', 'dehydration', 'dried food', 'food preservation', 'preservation', 'jerky'] },
  { lang: 'en', q: 'How long can canned food stay safe to eat?', expect: ['canned food', 'canning', 'shelf life', 'food preservation', 'best before', 'food storage'] },
  { lang: 'ru', q: 'Как построить укрытие на морозе?', expect: ['shelter', 'snow cave', 'lean-to', 'debris hut', 'bivouac', 'emergency shelter'] },
  { lang: 'en', q: 'How do you build a lean-to shelter?', expect: ['lean-to', 'lean to', 'shelter', 'debris hut', 'bivouac'] },
  { lang: 'ru', q: 'Как подключить солнечные панели к аккумулятору?', expect: ['solar panel', 'solar panels', 'photovoltaic', 'charge controller', 'battery', 'solar cell'] },
  { lang: 'en', q: 'What does a charge controller do in a solar system?', expect: ['charge controller', 'solar charge controller', 'charge regulator', 'photovoltaic', 'solar panel'] },
  { lang: 'ru', q: 'Что такое напряжение и сила тока?', expect: ['voltage', 'electric current', 'ampere', 'electricity'] },
  { lang: 'en', q: 'How does a generator produce electricity?', expect: ['electric generator', 'generator', 'electromagnetic induction', 'electricity', 'dynamo'] },
  { lang: 'ru', q: 'Как работает рычаг и зачем нужен блок?', expect: ['lever', 'pulley', 'mechanical advantage', 'simple machine'] },
  { lang: 'en', q: 'What is a simple machine?', expect: ['simple machine', 'lever', 'pulley', 'inclined plane', 'wheel and axle'] },
  { lang: 'ru', q: 'Как работает шестерня и зубчатая передача?', expect: ['gear', 'gears', 'gear train'] },
  { lang: 'en', q: 'How does friction affect moving parts?', expect: ['friction', 'coefficient of friction', 'lubrication'] },
];

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when one of the expected words or phrases is a whole word in the source's title, heading or text. */
function matches(hit, expect) {
  const text = `${hit.title}\n${hit.heading}\n${hit.text}`;
  return expect.some((w) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{N}])`, 'iu').test(text));
}

/**
 * run(deps) -> {code, ru, en, all, rewriteFailed, rows}. deps: {settings, indexes, unindexed, zimFor, backend, extractPdf,
 * noModel, zimDir, questions, out(line)}. Without any archive prints a message and returns code 1.
 */
async function run(deps) {
  const out = deps.out || ((line) => console.log(line));
  const { settings, indexes = [], unindexed = [], zimFor, backend, extractPdf, noModel = false, questions = QUESTIONS } = deps;
  if (!indexes.length && !unindexed.length) {
    out(`No archives found in ${deps.zimDir || 'the archive folder'}. Put .zim files there and run the indexer (see README).`);
    return { code: 1 };
  }
  const count = { ru: { hit: 0, total: 0 }, en: { hit: 0, total: 0 } };
  const rows = [];
  let rewriteFailed = 0;
  for (const [i, item] of questions.entries()) {
    const t0 = Date.now();
    const warnings = [];
    let queries;
    let titles;
    if (noModel) {
      queries = [item.q];
      titles = guessTitles(item.q);
    } else {
      const rw = await rewriteQuery({ backend, question: item.q, history: [], num_ctx: settings.num_ctx });
      if (!rw.ok) {
        rewriteFailed += 1;
        warnings.push('rewrite-failed');
      }
      queries = rw.queries;
      titles = rw.titles;
    }
    let hits = [];
    let error = '';
    try {
      const found = await search({
        question: item.q,
        queries,
        titles,
        indexes,
        unindexed,
        zimFor,
        embed: (texts, sig) => backend.embed(texts, sig),
        topK: Math.max(SOURCES_CHECKED, settings.topK),
        extractPdf,
      });
      hits = found.hits;
      warnings.push(...found.warnings);
    } catch (e) {
      error = String((e && e.message) || e);
    }
    const pos = hits.slice(0, SOURCES_CHECKED).findIndex((h) => matches(h, item.expect));
    const hit = pos >= 0;
    count[item.lang].total += 1;
    if (hit) count[item.lang].hit += 1;
    const row = { n: i + 1, lang: item.lang, q: item.q, hit, source: hit ? pos + 1 : 0, ms: Date.now() - t0, warnings, error };
    rows.push(row);
    out(`${hit ? 'hit ' : 'miss'} ${String(row.n).padStart(2)} ${item.lang} ${hit ? `#${row.source}` : '  -'} ${String(row.ms).padStart(6)} ms  ${item.q}`
      + (warnings.length ? `  [${warnings.join(', ')}]` : '')
      + (error ? `  error: ${error}` : ''));
  }
  const all = { hit: count.ru.hit + count.en.hit, total: count.ru.total + count.en.total };
  out('');
  out(`ru: ${count.ru.hit}/${count.ru.total}`);
  out(`en: ${count.en.hit}/${count.en.total}`);
  out(`all: ${all.hit}/${all.total}`);
  out(noModel ? 'query rewrite: skipped (--no-model)' : `query rewrite not understood (ok:false): ${rewriteFailed} of ${questions.length}`);
  return { code: 0, ru: count.ru, en: count.en, all, rewriteFailed, rows };
}

async function main(argv) {
  const noModel = argv.includes('--no-model');
  const ROOT = path.join(__dirname, '..');
  const DATA_DIR = process.env.SLA_DATA_DIR || path.join(ROOT, 'data');
  const ZIM_DIR = process.env.SLA_ZIM_DIR || path.join(ROOT, 'kb', 'zim');
  const INDEX_DIR = process.env.SLA_INDEX_DIR || path.join(ROOT, 'kb', 'index');
  const settings = settingsStore.load(path.join(DATA_DIR, 'settings.json'));
  const archives = createArchives({ zimDir: ZIM_DIR, indexDir: INDEX_DIR });
  const indexes = loadLibrary(INDEX_DIR);
  try {
    const backend = createBackend({ getSettings: () => settings });
    const res = await run({
      settings,
      indexes,
      unindexed: archives.unindexed(),
      zimFor: (a) => archives.zim(a),
      backend,
      extractPdf: extractPdfPages,
      noModel,
      zimDir: ZIM_DIR,
    });
    return res.code;
  } finally {
    for (const ix of indexes) ix.close();
    archives.close();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (e) => {
    console.error(String((e && e.message) || e));
    process.exitCode = 1;
  });
}

module.exports = { run, main, matches, QUESTIONS };
