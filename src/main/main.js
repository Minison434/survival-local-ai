const { app, BrowserWindow, ipcMain, session, protocol, nativeImage, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const settingsStore = require('../settings');
const { createBackend } = require('../backend');
const { loadLibrary } = require('../store');
const { createEngine } = require('../engine');
const { createArchives, parseKbUrl } = require('./archives');
const { extractPdfPages } = require('../pdf');
const { gpuInfo } = require('./sysinfo');

const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = process.env.SLA_DATA_DIR || path.join(ROOT, 'data');
const ZIM_DIR = process.env.SLA_ZIM_DIR || path.join(ROOT, 'kb', 'zim');
const INDEX_DIR = process.env.SLA_INDEX_DIR || path.join(ROOT, 'kb', 'index');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

protocol.registerSchemesAsPrivileged([{ scheme: 'kb', privileges: { standard: true, secure: true } }]);

let settings = settingsStore.load(SETTINGS_FILE);
const archives = createArchives({ zimDir: ZIM_DIR, indexDir: INDEX_DIR });

// The search index is loaded on first use and reloaded when an index changes on disk.
let library = { at: 0, stamp: '', list: [] };
function currentLibrary() {
  let stamp = '';
  try {
    stamp = fs.readdirSync(INDEX_DIR).map((d) => {
      try { return `${d}:${fs.statSync(path.join(INDEX_DIR, d, 'meta.json')).mtimeMs}`; } catch { return d; }
    }).join('|');
  } catch { /* no index yet */ }
  if (stamp !== library.stamp) {
    for (const ix of library.list) ix.close();
    library = { at: Date.now(), stamp, list: loadLibrary(INDEX_DIR) };
  }
  return library.list;
}

const backend = createBackend({ getSettings: () => settings });
const engine = createEngine({
  getLibrary: currentLibrary,
  getUnindexed: () => archives.unindexed(),
  zimFor: (archive) => archives.zim(archive),
  getSettings: () => settings,
  backend,
  extractPdf: extractPdfPages,
});

const broadcast = (channel, payload) => {
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send(channel, payload);
};

/** A photo from the window as a JPEG of at most 1280 px, base64; throws for something that is not an image. */
function preparePhoto(dataBase64) {
  const buf = Buffer.from(String(dataBase64), 'base64');
  if (!buf.length || buf.length > 40 * 1024 * 1024) throw new Error('The photo is empty or too large');
  let img = nativeImage.createFromBuffer(buf);
  if (img.isEmpty()) throw new Error('This file is not a picture I can read');
  const { width, height } = img.getSize();
  const big = Math.max(width, height);
  if (big > 1280) img = img.resize({ width: Math.round((width * 1280) / big), height: Math.round((height * 1280) / big), quality: 'good' });
  return img.toJPEG(85).toString('base64');
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    title: 'SurvivalLocalAI',
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.removeMenu();
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
}

let abort = null;
let indexer = null;

app.setAppUserModelId('local.survival.ai');

app.whenReady().then(() => {
  // The page may load only its own files and the archive pictures (kb:); every other request is cancelled.
  session.defaultSession.webRequest.onBeforeRequest((d, cb) => {
    cb({ cancel: !(d.url.startsWith('file://') || d.url.startsWith('kb://') || d.url.startsWith('devtools://')) });
  });
  protocol.handle('kb', (req) => {
    const p = parseKbUrl(req.url);
    const r = p && archives.resource(p.archive, p.ns, p.url);
    if (!r) return new Response('not found', { status: 404 });
    return new Response(r.data, { headers: { 'content-type': r.mime, 'cache-control': 'max-age=3600' } });
  });

  ipcMain.handle('settings:get', () => ({ schema: settingsStore.SCHEMA, values: settings }));
  ipcMain.handle('settings:save', (_e, values) => { settings = settingsStore.save(SETTINGS_FILE, values); return settings; });
  ipcMain.handle('models:list', () => backend.status());
  ipcMain.handle('library:list', () => archives.list());
  ipcMain.handle('chat:reset', () => engine.reset());

  ipcMain.on('ask', async (e, { question, photo }) => {
    abort?.abort();
    abort = new AbortController();
    const mine = abort;
    let image = '';
    try {
      if (photo) image = preparePhoto(photo);
    } catch (err) {
      return e.sender.send('ask:event', { type: 'error', message: err.message });
    }
    // only the current question may talk to the window: an old one cancelled by a new question stays silent
    const send = (ev) => { if (abort === mine && !e.sender.isDestroyed()) e.sender.send('ask:event', ev); };
    await engine.ask({ question, image }, send, mine.signal);
    if (abort === mine) abort = null;
  });
  ipcMain.on('ask:cancel', () => abort?.abort());

  ipcMain.handle('article:get', (_e, { archive, url, ns }) => {
    try { return archives.article(String(archive), String(url), ns === 'I' || ns === 'A' ? ns : 'C'); } catch (err) { return { error: String(err.message || err) }; }
  });
  ipcMain.handle('article:pictures', (_e, { archive, url }) => { try { return archives.pictures(String(archive), String(url)); } catch { return []; } });
  ipcMain.handle('pdf:open', async (_e, { archive, url }) => {
    const r = archives.resource(String(archive), 'C', String(url));
    if (!r || r.mime !== 'application/pdf') return { ok: false, error: 'not a PDF' };
    const file = path.join(os.tmpdir(), `sla-${Date.now()}-${path.basename(String(url)).replace(/[^\w.-]+/g, '_').slice(-60) || 'book.pdf'}`);
    fs.writeFileSync(file, r.data);
    const err = await shell.openPath(file);
    return err ? { ok: false, error: err } : { ok: true };
  });

  // Building an index runs in a separate process, so the window stays smooth. One at a time.
  ipcMain.handle('index:start', (_e, { archive }) => {
    if (indexer) return { ok: false, error: 'An index is already being built' };
    const item = archives.list().find((a) => a.archive === String(archive));
    if (!item) return { ok: false, error: 'Unknown archive' };
    const args = [path.join(ROOT, 'tools', 'build-index.js'), item.file];
    if (settings.gpuIndexing) args.push('--gpu');
    indexer = spawn(process.execPath, args, { cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, windowsHide: true });
    const tell = (line) => broadcast('index:event', { archive: item.archive, line: String(line).trim().slice(-200) });
    indexer.stdout.on('data', (b) => String(b).split('\n').filter(Boolean).forEach(tell));
    indexer.stderr.on('data', (b) => tell(`! ${b}`));
    indexer.on('close', (code) => { indexer = null; broadcast('index:event', { archive: item.archive, finished: true, code }); });
    return { ok: true };
  });
  ipcMain.handle('index:stop', () => { if (indexer) indexer.kill('SIGINT'); return { ok: true }; });

  createWindow();
  const poll = async () => {
    if (!BrowserWindow.getAllWindows().length) return;
    let loaded = [];
    try {
      const r = await fetch('http://127.0.0.1:11434/api/ps', { signal: AbortSignal.timeout(3000) });
      loaded = (await r.json()).models.map((m) => ({ name: m.name, vramGb: Math.round((m.size_vram / 1e9) * 10) / 10 }));
    } catch { /* Ollama is off */ }
    broadcast('sys:status', { gpu: await gpuInfo(), loaded, indexing: Boolean(indexer) });
  };
  setInterval(poll, 3000);
  poll();
});

app.on('window-all-closed', () => { archives.close(); app.quit(); });
