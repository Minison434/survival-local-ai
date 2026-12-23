// Builds the search index of archives in kb/zim with the local embedding model (bge-m3) in Ollama.
// Usage: node tools/build-index.js <part of an archive name> ... [--gpu] [--max N] [--list]
// The embedding server and model come from data/settings.json (see src/backend.js). Stoppable (Ctrl+C) and resumable: run it again to go on.
// --gpu uses the graphics card in Ollama (much faster, but share it politely); it does nothing for an embedding server.
const fs = require('fs');
const path = require('path');
const { buildIndex } = require('../src/indexer');
const { extractPdfPages } = require('../src/pdf');
const settingsStore = require('../src/settings');
const { createBackend } = require('../src/backend');
const { slug } = require('../src/store');

const ROOT = path.join(__dirname, '..');
const ZIM_DIR = path.join(ROOT, 'kb', 'zim');
const OUT = path.join(ROOT, 'kb', 'index');
const DATA_DIR = process.env.SLA_DATA_DIR || path.join(ROOT, 'data');

async function main(argv) {
  const gpu = argv.includes('--gpu');
  const maxAt = argv.indexOf('--max');
  const max = maxAt >= 0 ? Number(argv[maxAt + 1]) : Infinity;
  const names = argv.filter((a, i) => !a.startsWith('--') && !(maxAt >= 0 && i === maxAt + 1));
  const all = fs.readdirSync(ZIM_DIR).filter((f) => f.endsWith('.zim'));
  if (argv.includes('--list')) {
    for (const f of all) {
      let status = 'not indexed';
      try {
        const m = JSON.parse(fs.readFileSync(path.join(OUT, slug(f), 'meta.json'), 'utf8'));
        status = `${m.chunks} chunks${m.done ? ', done' : `, stopped at entry ${m.lastEntry}`}`;
      } catch { /* none */ }
      console.log(`${f.padEnd(60)} ${status}`);
    }
    return 0;
  }
  const todo = names.length ? all.filter((f) => names.some((n) => f.includes(n))) : all;
  if (!todo.length) { console.error('no archive matches'); return 1; }
  const settings = settingsStore.load(path.join(DATA_DIR, 'settings.json'));
  const backend = createBackend({ getSettings: () => settings });
  const ac = new AbortController();
  process.on('SIGINT', () => { console.error('\nstopping after this batch...'); ac.abort(); });
  const probe = await backend.embed(['probe'], ac.signal, { gpu });
  const dims = probe[0].length;
  for (const f of todo) {
    console.log(`== ${f}`);
    let lastLog = 0;
    const meta = await buildIndex({
      zimPath: path.join(ZIM_DIR, f),
      outRoot: OUT,
      embed: (texts) => backend.embed(texts, ac.signal, { gpu }),
      dims,
      model: settings.embedModel,
      extractPdf: extractPdfPages,
      max,
      signal: ac.signal,
      onProgress: (p) => {
        if (Date.now() - lastLog < 10000 && !p.done) return;
        lastLog = Date.now();
        console.log(`   entry ${p.entry}/${p.of}  chunks ${p.chunks}  ${p.seconds}s${p.done ? '  DONE' : ''}`);
      },
    });
    console.log(`   ${meta.chunks} chunks, skipped: ${JSON.stringify(meta.skipped)}`);
    if (ac.signal.aborted) return 130;
  }
  return 0;
}

main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(e.stack || e); process.exit(1); });
