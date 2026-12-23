const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const openai = require('../src/openai');
const ollama = require('../src/ollama');
const { createBackend } = require('../src/backend');

// Fake servers on 127.0.0.1, port 0: nothing leaves this computer.
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function serve(handler) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => handler(req, res, raw ? JSON.parse(raw) : null));
    });
    server.listen(0, '127.0.0.1', () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

const stop = (server) => new Promise((resolve) => { server.closeAllConnections(); server.close(() => resolve()); });

function json(res, status, obj) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

/** Writes the parts one by one with a small pause, so the client sees them as separate packets. */
async function reply(res, parts, type = 'text/event-stream', end = true) {
  res.writeHead(200, { 'content-type': type });
  for (const p of parts) { res.write(p); await wait(5); }
  if (end) res.end();
}

const deltaLine = (delta, finish = null) => `data: ${JSON.stringify({ choices: [{ delta, finish_reason: finish }] })}\n\n`;

/** A port with nothing listening on it. */
async function closedUrl(suffix = '/v1') {
  const s = await serve(() => {});
  await stop(s.server);
  return s.base + suffix;
}

const settingsOf = (over = {}) => ({
  backend: 'auto', serverUrl: 'http://127.0.0.1:8080/v1', chatModel: '', visionModel: '', embedModel: 'bge-m3', embedUrl: '', topK: 8, num_ctx: 4096, ...over,
});

/** Fake OpenAI-protocol server: lists models, answers chats with 'ok', keeps the bodies it got. */
function openaiFake(models, hits = { n: 0, bodies: [] }) {
  return serve(async (req, res, body) => {
    hits.n += 1;
    if (req.url === '/v1/models') return json(res, 200, { data: models.map((id) => ({ id })) });
    if (req.url === '/v1/chat/completions') {
      hits.bodies.push(body);
      return reply(res, [deltaLine({ content: 'ok' }, 'stop'), 'data: [DONE]\n\n']);
    }
    return json(res, 404, {});
  });
}

/** Fake Ollama: installed model names, a fixed chat and an embedding answer. */
function ollamaFake(names, hits = { n: 0, bodies: [] }) {
  return serve(async (req, res, body) => {
    hits.n += 1;
    if (req.url === '/api/tags') return json(res, 200, { models: names.map((name) => ({ name, size: 1e9, capabilities: ['completion'] })) });
    if (req.url === '/api/chat') {
      hits.bodies.push(body);
      const ndjson = Buffer.from(
        `${JSON.stringify({ message: { role: 'assistant', content: 'Boil' }, done: false })}\n`
        + `${JSON.stringify({ message: { role: 'assistant', content: ' it' }, done: false })}\n`
        + `${JSON.stringify({ done: true, done_reason: 'stop' })}\n`,
      );
      return reply(res, [ndjson.subarray(0, 15), ndjson.subarray(15)], 'application/x-ndjson');
    }
    if (req.url === '/api/embed') {
      hits.bodies.push(body);
      return json(res, 200, { embeddings: body.input.map((_, i) => [i + 1, 0]) });
    }
    return json(res, 404, {});
  });
}

test('openai: models from GET /models', async () => {
  const f = await openaiFake(['Qwen3-30B-A3B-Q4_K_M.gguf', 'B+C']);
  try {
    const list = await openai.listModels({ base: `${f.base}/v1` });
    assert.deepStrictEqual(list, [
      { name: 'Qwen3-30B-A3B-Q4_K_M.gguf', sizeGb: 0, capabilities: [] },
      { name: 'B+C', sizeGb: 0, capabilities: [] },
    ]);
  } finally { await stop(f.server); }
});

test('openai stream: split inside a line and inside a UTF-8 character, comments skipped', async () => {
  const buf = Buffer.from(`: keep-alive\n\n${deltaLine({ content: 'Пить' })}${deltaLine({ content: ' воду 💧' })}${deltaLine({}, 'stop')}data: [DONE]\n\n`);
  const cuts = [20, buf.indexOf('П') + 1, buf.indexOf('💧') + 2].sort((a, b) => a - b);
  const points = [0, ...cuts, buf.length];
  const parts = points.slice(0, -1).map((p, i) => buf.subarray(p, points[i + 1]));
  const f = await serve((req, res) => reply(res, parts));
  try {
    const tokens = [];
    const r = await openai.chat({ base: `${f.base}/v1`, model: 'm', messages: [{ role: 'user', content: 'hi' }] }, { onToken: (p) => tokens.push(p) });
    assert.strictEqual(r.content, 'Пить воду 💧');
    assert.strictEqual(r.thinking, '');
    assert.strictEqual(r.finish, 'stop');
    assert.strictEqual(tokens.map((t) => t.content).join(''), 'Пить воду 💧');
  } finally { await stop(f.server); }
});

test('openai stream: reasoning goes to thinking, not to content', async () => {
  const f = await serve((req, res) => reply(res, [deltaLine({ reasoning_content: 'let me think' }), deltaLine({ reasoning: ' more' }), deltaLine({ content: 'Answer' }), deltaLine({}, 'stop'), 'data: [DONE]\n\n']));
  try {
    const r = await openai.chat({ base: `${f.base}/v1`, model: 'm', messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(r.thinking, 'let me think more');
    assert.strictEqual(r.content, 'Answer');
  } finally { await stop(f.server); }
});

test('openai body: thinking off by default, options mapped, pictures become image_url', async () => {
  const hits = { n: 0, bodies: [] };
  const f = await openaiFake(['m'], hits);
  try {
    const base = `${f.base}/v1`;
    await openai.chat({ base, model: 'Qwen', messages: [{ role: 'user', content: 'hi' }], options: { temperature: 0.2, num_predict: 500 } });
    const b = hits.bodies[0];
    assert.strictEqual(b.model, 'Qwen');
    assert.strictEqual(b.stream, true);
    assert.strictEqual(b.temperature, 0.2);
    assert.strictEqual(b.max_tokens, 500);
    assert.deepStrictEqual(b.chat_template_kwargs, { enable_thinking: false });
    await openai.chat({ base, model: 'Qwen', messages: [{ role: 'user', content: 'hi' }], think: true });
    assert.deepStrictEqual(hits.bodies[1].chat_template_kwargs, { enable_thinking: true });
    assert.strictEqual('max_tokens' in hits.bodies[1], false);

    await openai.chat({ base, model: 'V', messages: [{ role: 'user', content: 'look', images: ['QUJD'] }] });
    const m = hits.bodies[2].messages[0];
    assert.deepStrictEqual(m, {
      role: 'user',
      content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QUJD' } }],
    });
    assert.ok(!('images' in m));
  } finally { await stop(f.server); }
});

test('openai stream closed without [DONE] and without finish is an error', async () => {
  const f = await serve((req, res) => reply(res, [deltaLine({ content: 'half' })]));
  try {
    await assert.rejects(
      openai.chat({ base: `${f.base}/v1`, model: 'm', messages: [{ role: 'user', content: 'hi' }] }),
      /the model server closed the stream before the answer was complete/,
    );
  } finally { await stop(f.server); }
});

test('openai HTTP error gives the code and the start of the body', async () => {
  const f = await serve((req, res) => json(res, 500, { error: 'boom' }));
  try {
    await assert.rejects(openai.chat({ base: `${f.base}/v1`, model: 'm', messages: [] }), /model server HTTP 500: .*boom/);
  } finally { await stop(f.server); }
});

test('openai stream: abort during the stream rejects', { timeout: 10000 }, async () => {
  const f = await serve((req, res) => reply(res, [deltaLine({ content: 'part' })], 'text/event-stream', false));
  try {
    const ac = new AbortController();
    await assert.rejects(
      openai.chat({ base: `${f.base}/v1`, model: 'm', messages: [{ role: 'user', content: 'x' }], signal: ac.signal }, { onToken: () => ac.abort() }),
    );
  } finally { await stop(f.server); }
});

test('redirects are refused (openai and ollama)', async () => {
  const f = await serve((req, res) => { res.writeHead(302, { location: '/elsewhere' }); res.end(); });
  try {
    await assert.rejects(openai.listModels({ base: `${f.base}/v1` }));
    await assert.rejects(openai.chat({ base: `${f.base}/v1`, model: 'm', messages: [] }));
    await assert.rejects(ollama.listModels({ base: f.base }));
  } finally { await stop(f.server); }
});

test('addresses off this computer are refused before any request', async () => {
  const nofetch = () => { throw new Error('must not be called'); };
  await assert.rejects(openai.listModels({ base: 'http://192.0.2.5:8080/v1', fetchFn: nofetch }), /blocked/);
  await assert.rejects(openai.chat({ base: 'http://198.51.100.2:8080/v1', model: 'm', messages: [], fetchFn: nofetch }), /blocked/);
  await assert.rejects(ollama.chat({ base: 'http://192.0.2.5:11434', model: 'm', messages: [], fetchFn: nofetch }), /blocked/);
});

test('auto: the OpenAI-protocol server is used when it runs; Ollama is not asked', async () => {
  const o = await openaiFake(['A.gguf', 'B']);
  const hitsL = { n: 0 };
  const l = await ollamaFake(['llama3:8b'], hitsL);
  try {
    const b = createBackend({ getSettings: () => settingsOf({ serverUrl: `${o.base}/v1` }), ollamaUrl: l.base });
    assert.deepStrictEqual(await b.status(), {
      ok: true, backend: 'openai', base: `${o.base}/v1`, model: 'A.gguf', visionModel: 'A.gguf', models: ['A.gguf', 'B'],
    });
    assert.strictEqual(hitsL.n, 0);
  } finally { await stop(o.server); await stop(l.server); }
});

test('auto: no OpenAI-protocol server -> Ollama; gemma4:12b preferred; embedding models skipped', async () => {
  const l1 = await ollamaFake(['bge-m3:latest', 'llama3:8b']);
  const l2 = await ollamaFake(['bge-m3:latest', 'gemma4:12b', 'llama3:8b']);
  const serverUrl = await closedUrl();
  try {
    const b1 = createBackend({ getSettings: () => settingsOf({ serverUrl }), ollamaUrl: l1.base });
    const b2 = createBackend({ getSettings: () => settingsOf({ serverUrl }), ollamaUrl: l2.base });
    const s1 = await b1.status();
    assert.strictEqual(s1.backend, 'ollama');
    assert.strictEqual(s1.model, 'llama3:8b');
    assert.strictEqual((await b2.status()).model, 'gemma4:12b');
  } finally { await stop(l1.server); await stop(l2.server); }
});

test('auto: nothing running -> a clear error, from status and from chat', async () => {
  const serverUrl = await closedUrl();
  const ollamaUrl = await closedUrl('');
  const b = createBackend({ getSettings: () => settingsOf({ serverUrl }), ollamaUrl });
  const msg = `No model server is running. Start llama-server (or Strata) at ${serverUrl} or Ollama at ${ollamaUrl}.`;
  assert.deepStrictEqual(await b.status(), { ok: false, error: msg });
  await assert.rejects(b.chat({ role: 'chat', messages: [] }), { message: msg });
});

test('backend openai only: its own message; ollama only: its own message', async () => {
  const serverUrl = await closedUrl();
  const ollamaUrl = await closedUrl('');
  const bo = createBackend({ getSettings: () => settingsOf({ backend: 'openai', serverUrl }), ollamaUrl });
  assert.deepStrictEqual(await bo.status(), { ok: false, error: `No model server is running. Start llama-server (or Strata) at ${serverUrl}.` });
  const bl = createBackend({ getSettings: () => settingsOf({ backend: 'ollama' }), ollamaUrl });
  assert.deepStrictEqual(await bl.status(), { ok: false, error: `No model server is running. Start Ollama at ${ollamaUrl}.` });
});

test('empty answer model = first model listed; Ollama without a chat model is an error', async () => {
  const o = await openaiFake(['A.gguf', 'B']);
  const hits = { n: 0, bodies: [] };
  const l = await ollamaFake(['bge-m3:latest'], hits);
  try {
    const b = createBackend({ getSettings: () => settingsOf({ serverUrl: `${o.base}/v1`, visionModel: 'V' }), ollamaUrl: l.base });
    const r = await b.chat({ role: 'chat', messages: [{ role: 'user', content: 'hi' }] });
    assert.strictEqual(r.model, 'A.gguf');
    assert.strictEqual(r.backend, 'openai');
    assert.strictEqual(r.content, 'ok');
    assert.strictEqual((await b.chat({ role: 'vision', messages: [] })).model, 'V');
    const bl = createBackend({ getSettings: () => settingsOf({ backend: 'ollama' }), ollamaUrl: l.base });
    assert.deepStrictEqual(await bl.status(), { ok: false, error: 'no chat model installed in Ollama' });
  } finally { await stop(o.server); await stop(l.server); }
});

test('ollama chat through the backend: finish from done_reason, split NDJSON', async () => {
  const l = await ollamaFake(['llama3:8b']);
  try {
    const b = createBackend({ getSettings: () => settingsOf({ backend: 'ollama' }), ollamaUrl: l.base });
    const tokens = [];
    const r = await b.chat({ role: 'chat', messages: [{ role: 'user', content: 'hi' }] }, { onToken: (p) => tokens.push(p.content) });
    assert.strictEqual(r.content, 'Boil it');
    assert.strictEqual(r.finish, 'stop');
    assert.strictEqual(r.backend, 'ollama');
    assert.strictEqual(r.model, 'llama3:8b');
    assert.deepStrictEqual(tokens, ['Boil', ' it']);
  } finally { await stop(l.server); }
});

test('embed: OpenAI-protocol answer is put back in input order; wrong shape is an error', async () => {
  const bodies = [];
  const e = await serve(async (req, res, body) => {
    bodies.push(body);
    if (body.input[0] === 'bad') return json(res, 200, { data: [{ index: 0, embedding: [1] }, { index: 0, embedding: [2] }] });
    return json(res, 200, { data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }] });
  });
  try {
    const b = createBackend({ getSettings: () => settingsOf({ embedUrl: `${e.base}/v1` }), ollamaUrl: 'http://127.0.0.1:1' });
    assert.deepStrictEqual(await b.embed(['a', 'b'], undefined), [[1, 0], [0, 1]]);
    assert.deepStrictEqual(bodies[0], { model: 'bge-m3', input: ['a', 'b'] });
    await assert.rejects(b.embed(['bad', 'x'], undefined), { message: 'embedding answer has the wrong shape' });
  } finally { await stop(e.server); }
});

test('embed through Ollama: num_gpu 0 unless gpu is asked; wrong count is an error', async () => {
  const bodies = [];
  const l = await serve(async (req, res, body) => {
    bodies.push(body);
    if (body.input[0] === 'short') return json(res, 200, { embeddings: [[1]] });
    return json(res, 200, { embeddings: body.input.map((_, i) => [i + 1]) });
  });
  try {
    const b = createBackend({ getSettings: () => settingsOf({}), ollamaUrl: l.base });
    assert.deepStrictEqual(await b.embed(['a', 'b'], undefined), [[1], [2]]);
    assert.deepStrictEqual(bodies[0].options, { num_gpu: 0 });
    await b.embed(['a'], undefined, { gpu: true });
    assert.strictEqual('options' in bodies[1], false);
    await assert.rejects(b.embed(['short', 'x'], undefined), { message: 'embedding answer has the wrong shape' });
  } finally { await stop(l.server); }
});

test('a signal that is already aborted stops at once, no fallback to Ollama', async () => {
  const hitsL = { n: 0 };
  const l = await ollamaFake(['llama3:8b'], hitsL);
  let fetches = 0;
  const countingFetch = (...a) => { fetches += 1; return fetch(...a); };
  const serverUrl = await closedUrl();
  try {
    const b = createBackend({ getSettings: () => settingsOf({ serverUrl }), ollamaUrl: l.base, fetchFn: countingFetch });
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(b.chat({ role: 'chat', messages: [], signal: ac.signal }), { message: 'Cancelled' });
    await assert.rejects(b.embed(['a'], ac.signal), { message: 'Cancelled' });
    assert.strictEqual(fetches, 0);
    assert.strictEqual(hitsL.n, 0);
  } finally { await stop(l.server); }
});
