// End to end: the real src/main/main.js with a stubbed 'electron' module and a fake OpenAI-protocol server on 127.0.0.1.
// The archive has no search index: it is searched by its titles and words, the embedding server answers 404 (no vectors).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { REWRITE_SYSTEM } = require('../src/query');
const { makeZim } = require('./helpers/makezim');

// ---- electron stub -------------------------------------------------------------------------------------------
const handles = new Map();
const listeners = new Map();
let markReady;
const ready = new Promise((r) => { markReady = r; });
const electronStub = {
  app: { whenReady: () => ready, setAppUserModelId() {}, on() {}, quit() {} },
  BrowserWindow: class {
    constructor() {}
    removeMenu() {}
    loadFile() {}
    static getAllWindows() { return []; } // no window: the status poll returns at once (no GPU or Ollama probe)
  },
  ipcMain: {
    handle: (ch, fn) => handles.set(ch, fn),
    on: (ch, fn) => listeners.set(ch, fn),
  },
  session: { defaultSession: { webRequest: { onBeforeRequest() {} } } },
  protocol: { registerSchemesAsPrivileged() {}, handle() {} },
  nativeImage: { createFromBuffer: () => ({ isEmpty: () => true }) },
  shell: { openPath: async () => '' },
};
const origLoad = Module._load;
Module._load = function patched(request, ...rest) {
  if (request === 'electron') return electronStub;
  return origLoad.call(this, request, ...rest);
};

// the status poll is an interval in main.js: make it inert for the test run
const realSetInterval = global.setInterval;
global.setInterval = () => ({ unref() {}, ref() {} });

// ---- fake model server ---------------------------------------------------------------------------------------
const state = { answer: '', fix: '', hangNext: false, log: [], pending: [] };

function sse(res, text) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const mid = Math.ceil(text.length / 2);
  for (const piece of [text.slice(0, mid), text.slice(mid)]) {
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`);
  }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

function hang(res, text) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(0, 5) } }] })}\n\n`);
  state.pending.push(res);
  res.on('close', () => { state.pending = state.pending.filter((r) => r !== res); });
}

function startFake() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ data: [{ id: 'fake-model' }] }));
      }
      if (req.method === 'POST' && req.url === '/v1/embeddings') {
        res.writeHead(404, { 'content-type': 'text/plain' });
        return res.end('no embeddings on this server');
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
          const { messages } = JSON.parse(body);
          const last = String(messages[messages.length - 1].content || '');
          if (messages[0].content === REWRITE_SYSTEM) {
            state.log.push('rewrite');
            return sse(res, JSON.stringify({ queries: ['how to boil water'], titles: ['Boiling water', 'Chlorine dose'] }));
          }
          if (last.startsWith('Your previous answer has problems')) {
            state.log.push('fix');
            return sse(res, state.fix);
          }
          state.log.push('answer');
          if (state.hangNext) {
            state.hangNext = false;
            return hang(res, state.answer);
          }
          return sse(res, state.answer);
        });
        return undefined;
      }
      res.writeHead(404);
      return res.end();
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// ---- setup ---------------------------------------------------------------------------------------------------
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-e2e-'));
const DATA = path.join(root, 'data');
const ZIM = path.join(root, 'zim');
const INDEX = path.join(root, 'index');
let server;
let main;

const boilHtml = '<html><head><title>Boiling water</title></head><body><h1>Boiling water</h1><p>Boil water for one minute.</p></body></html>';
const doseHtml = '<html><head><title>Chlorine dose</title></head><body><h1>Chlorine dose</h1><p>Add 2 drops of 2% chlorine solution per litre of water and wait 30 minutes.</p></body></html>';

function callHandle(ch, ...args) { return handles.get(ch)(null, ...args); }

/** A fake window sender: records every ask:event. */
function sender() {
  const log = [];
  return { log, sender: { send: (ch, ev) => { if (ch === 'ask:event') log.push(ev); }, isDestroyed: () => false } };
}

async function waitFor(pred, what) {
  const until = Date.now() + 5000;
  while (!pred()) {
    if (Date.now() > until) throw new Error(`timeout: ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

before(async () => {
  server = await startFake();
  const base = `http://127.0.0.1:${server.address().port}/v1`;
  fs.mkdirSync(DATA, { recursive: true });
  fs.mkdirSync(ZIM, { recursive: true });
  fs.mkdirSync(INDEX, { recursive: true });
  fs.writeFileSync(path.join(DATA, 'settings.json'), JSON.stringify({ backend: 'openai', serverUrl: base, embedUrl: base }));
  makeZim(path.join(ZIM, 'survival-test_2026-01.zim'), {
    listing: 'header',
    entries: [
      { ns: 'C', url: 'Boiling_water', title: 'Boiling water', mime: 'text/html', content: boilHtml },
      { ns: 'C', url: 'Chlorine_dose', title: 'Chlorine dose', mime: 'text/html', content: doseHtml },
    ],
  });
  process.env.SLA_DATA_DIR = DATA;
  process.env.SLA_ZIM_DIR = ZIM;
  process.env.SLA_INDEX_DIR = INDEX;
  main = require('../src/main/main.js');
  markReady();
  await ready.then(() => {}); // main's whenReady callback has run: the handlers exist
});

after(async () => {
  global.setInterval = realSetInterval;
  Module._load = origLoad;
  for (const r of state.pending) r.destroy();
  if (server) {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  }
  fs.rmSync(root, { recursive: true, force: true });
});

const QUESTION = 'How long should I boil water to make it safe?';
const COMMON_ANSWER = 'Boil water for one minute [1].';

test('models:list reports the fake server and its model', async () => {
  const r = await callHandle('models:list');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.backend, 'openai');
  assert.strictEqual(r.model, 'fake-model');
});

test('library:list shows the archive without an index', async () => {
  const list = await callHandle('library:list');
  const item = list.find((a) => a.file === 'survival-test_2026-01.zim');
  assert.ok(item, 'archive listed');
  assert.strictEqual(item.indexed, false);
  assert.strictEqual(item.usable, true);
});

test('ask: status, sources, token, done in this order; the archive is searched without an index', async () => {
  state.answer = COMMON_ANSWER;
  state.fix = '';
  state.log = [];
  const s = sender();
  await listeners.get('ask')({ sender: s.sender }, { question: QUESTION });
  // a 'warning' (a risky topic) is allowed before the sources; this question is not one, but the order must hold either way
  const types = [];
  for (const ev of s.log) {
    const label = ev.type === 'status' ? `status:${ev.stage}` : ev.type;
    if (label === 'token' && types[types.length - 1] === 'token') continue;
    if (label === 'warning') continue;
    types.push(label);
  }
  assert.deepStrictEqual(types, ['status:query', 'status:search', 'sources', 'status:answer', 'token', 'status:checking', 'model', 'done']);
  const sources = s.log.find((e) => e.type === 'sources').hits;
  assert.strictEqual(sources[0].url, 'Boiling_water');
  assert.strictEqual(sources[0].archive, 'survival-test_2026-01');
  const done = s.log.at(-1);
  assert.strictEqual(done.content, COMMON_ANSWER);
  assert.strictEqual(done.check, null);
  assert.ok(done.notes.some((n) => /search by meaning/.test(n)), 'no-embeddings note');
  assert.deepStrictEqual(state.log, ['rewrite', 'answer']);
});

test('article:get opens the source page from the archive without an index', async () => {
  const list = await callHandle('library:list');
  const archive = list.find((a) => a.file === 'survival-test_2026-01.zim').archive;
  const art = await callHandle('article:get', { archive, url: 'Boiling_water', ns: 'C' });
  assert.strictEqual(art.kind, 'html');
  assert.match(art.html, /Boil water for one minute/);
});

test('wrong number and a wrong repeat: exactly one repeat, check in done', async () => {
  state.answer = 'Boil water for 5 minutes [1].';
  state.fix = 'Boil water for 5 minutes [1].';
  state.log = [];
  const s = sender();
  await listeners.get('ask')({ sender: s.sender }, { question: QUESTION });
  assert.deepStrictEqual(state.log, ['rewrite', 'answer', 'fix']);
  const done = s.log.at(-1);
  assert.strictEqual(done.type, 'done');
  assert.ok(done.check && done.check.lines.length >= 1, 'check present');
  assert.match(done.check.lines[0], /5 minutes/);
});

test('wrong number and a right repeat: check is null', async () => {
  state.answer = 'Boil water for 5 minutes [1].';
  state.fix = COMMON_ANSWER;
  state.log = [];
  const s = sender();
  await listeners.get('ask')({ sender: s.sender }, { question: QUESTION });
  assert.deepStrictEqual(state.log, ['rewrite', 'answer', 'fix']);
  const done = s.log.at(-1);
  assert.strictEqual(done.type, 'done');
  assert.strictEqual(done.check, null);
  assert.strictEqual(done.content, COMMON_ANSWER);
});

test('ask:cancel during the stream gives the error Cancelled', async () => {
  state.answer = COMMON_ANSWER;
  state.hangNext = true;
  const s = sender();
  const p = listeners.get('ask')({ sender: s.sender }, { question: QUESTION });
  await waitFor(() => s.log.some((e) => e.type === 'token'), 'first token');
  listeners.get('ask:cancel')({}, undefined);
  await p;
  const last = s.log.at(-1);
  assert.deepStrictEqual({ type: last.type, message: last.message }, { type: 'error', message: 'Cancelled' });
  assert.ok(!s.log.some((e) => e.type === 'done'), 'no done after cancel');
  await waitFor(() => state.pending.length === 0, 'the cancelled request is closed');
});

test('a new ask during an old one: the old ask sends nothing more', async () => {
  state.answer = COMMON_ANSWER;
  state.hangNext = true;
  const old = sender();
  const p1 = listeners.get('ask')({ sender: old.sender }, { question: QUESTION });
  await waitFor(() => old.log.some((e) => e.type === 'token'), 'old first token');
  const seenBefore = old.log.length;
  const fresh = sender();
  await listeners.get('ask')({ sender: fresh.sender }, { question: QUESTION });
  await p1;
  assert.strictEqual(old.log.length, seenBefore, 'old ask sent nothing after the new one started');
  assert.strictEqual(fresh.log.at(-1).type, 'done');
});
