const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { IndexWriter, ArchiveIndex } = require('../src/store');
const { buildMessages, pickHits, citedNumbers, SYSTEM } = require('../src/answer');
const { createEngine } = require('../src/engine');
const verify = require('../src/verify');
const { REWRITE_SYSTEM } = require('../src/query');

// the reply to the query rewrite (told apart from the answer by its system message)
const rewriteReply = { content: '{"queries": ["boil water safety"], "titles": ["Drinking water"]}', thinking: '' };
const isRewrite = (req) => req.messages[0].content === REWRITE_SYSTEM;

const DIMS = 8;
const vec = (i) => Array.from({ length: DIMS }, (_, j) => (j === i % DIMS ? 1 : 0.02));

function library() {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sla-')), 'water');
  const w = new IndexWriter(dir, { dims: DIMS, model: 'm', zim: 'water.zim', title: 'Water library' });
  const items = [
    { url: 'boil', title: 'Boiling water', heading: 'Safe drinking', text: 'Boil water for one minute (three at altitude).', kind: 'html' },
    { url: 'solar', title: 'Solar disinfection', heading: '', text: 'Leave clear bottles in sun for six hours.', kind: 'pdf', page: 4 },
    { url: 'fire', title: 'Fire starting', heading: '', text: 'Use dry tinder.', kind: 'html' },
  ];
  w.add(items, [vec(0), vec(1), vec(2)]);
  w.checkpoint(3, true);
  w.close();
  return [new ArchiveIndex(dir)];
}

test('citedNumbers keeps only real, unique citations', () => {
  assert.deepStrictEqual(citedNumbers('Boil it [1][3]. Also [3] and [9], [0], [12345].', 3), [1, 3]);
  assert.deepStrictEqual(citedNumbers('no citations', 3), []);
});

test('pickHits: floor, closeness to the best, maximum', () => {
  const h = (score) => ({ score, text: 't' });
  assert.deepStrictEqual(pickHits([h(0.8), h(0.7), h(0.5), h(0.3)]).map((x) => x.score), [0.8, 0.7]);
  assert.deepStrictEqual(pickHits([h(0.2), h(0.19)]), []);
  assert.strictEqual(pickHits(Array.from({ length: 20 }, () => h(0.9))).length, 8);
  assert.deepStrictEqual(pickHits([]), []);
});

test('buildMessages: rules, numbered sources, the question, short history', () => {
  const hits = [{ archiveTitle: 'Water', title: 'Boiling', heading: 'Safe', text: 'Boil it.', page: 3 }];
  const m = buildMessages({ question: 'How to purify water?', hits, history: Array.from({ length: 10 }, (_, i) => ({ role: 'user', content: `q${i}` })), photo: 'a bottle' });
  assert.strictEqual(m[0].content, SYSTEM);
  assert.strictEqual(m.length, 1 + 6 + 1);
  const last = m.at(-1).content;
  assert.match(last, /\[1\] Water > Boiling > Safe > page 3\nBoil it\./);
  assert.match(last, /QUESTION: How to purify water\?/);
  assert.match(last, /a bottle/);
  assert.match(buildMessages({ question: 'x', hits: [] }).at(-1).content, /nothing relevant was found/);
  assert.match(SYSTEM, /Never say an unknown plant, mushroom/);
});

test('engine: search, then an answer with sources and citations', async () => {
  const events = [];
  const calls = [];
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req, opts) => {
      if (isRewrite(req)) return rewriteReply;
      calls.push(req);
      opts?.onToken?.({ content: 'Boil water [1].', thinking: '' });
      return { content: 'Boil water [1].', thinking: '', backend: 'openai', model: 'qwen' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'How do I make water safe?' }, (e) => events.push(e));
  const types = events.map((e) => e.type);
  assert.deepStrictEqual(types, ['status', 'status', 'sources', 'status', 'token', 'status', 'model', 'done']);
  assert.deepStrictEqual(events.map((e) => e.stage).filter(Boolean), ['query', 'search', 'answer', 'checking']);
  const sources = events.find((e) => e.type === 'sources');
  const model = events.find((e) => e.type === 'model');
  assert.deepStrictEqual(model, { type: 'model', backend: 'openai', model: 'qwen' });
  assert.strictEqual(sources.hits[0].url, 'boil');
  assert.strictEqual(sources.hits[0].ns, 'C');
  assert.strictEqual(sources.hits[0].archiveTitle, 'Water library');
  assert.deepStrictEqual(events.at(-1).cited, [1]);
  assert.deepStrictEqual(events.at(-1).warnings, []);
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(calls[0].role, 'chat');
  assert.match(calls[0].messages.at(-1).content, /Boil water for one minute/);
});

test('engine: a photo is described first and its keywords drive the search', async () => {
  const events = [];
  const seenQueries = [];
  const backend = {
    embed: async (t) => { seenQueries.push(t[0]); return [vec(1)]; },
    chat: async (req) => {
      if (req.role === 'vision') return { content: 'A clear plastic bottle in sunlight.\nKEYWORDS: solar disinfection, bottle, water' };
      if (isRewrite(req)) return rewriteReply;
      return { content: 'Use the sun [1].', thinking: '' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'what is this', image: 'BASE64' }, (e) => events.push(e));
  assert.strictEqual(events[0].type, 'photo');
  assert.strictEqual(events[0].keywords, 'solar disinfection, bottle, water');
  assert.match(seenQueries[0], /what is this solar disinfection/);
  assert.strictEqual(events.find((e) => e.type === 'sources').hits[0].page, 4);
});

test('engine: no library, empty question and failures are reported, not thrown', async () => {
  const backend = { embed: async () => [vec(0)], chat: async () => ({ content: 'General advice.' }) };
  const s = () => ({ topK: 8, num_ctx: 4096 });
  let events = [];
  await createEngine({ getLibrary: () => [], backend, getSettings: s }).ask({ question: 'help' }, (e) => events.push(e));
  assert.strictEqual(events.at(-1).type, 'done');
  assert.strictEqual(events.at(-1).noLibrary, true);
  events = [];
  await createEngine({ getLibrary: () => [], backend, getSettings: s }).ask({ question: '  ' }, (e) => events.push(e));
  assert.strictEqual(events[0].type, 'error');
  events = [];
  const broken = { embed: async () => { throw new Error('Ollama is off'); }, chat: async () => ({ content: '' }) };
  await createEngine({ getLibrary: library, backend: broken, getSettings: s }).ask({ question: 'help' }, (e) => events.push(e));
  assert.deepStrictEqual(events.at(-1), { type: 'error', message: 'Ollama is off' });
});

test('engine: a cancelled answer reports Cancelled and is not written to history', async () => {
  const events = [];
  const controller = new AbortController();
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req, opts) => {
      if (isRewrite(req)) return rewriteReply;
      opts.onToken({ content: 'Boil', thinking: '' });
      controller.abort();
      throw new Error('aborted by the user');
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'water' }, (e) => events.push(e), controller.signal);
  assert.deepStrictEqual(events.at(-1), { type: 'error', message: 'Cancelled' });
  assert.ok(!events.some((e) => e.type === 'done'));
});

test('engine: the query rewrite (English queries) goes to the search embedding', async () => {
  const embedded = [];
  const backend = {
    embed: async (t) => { embedded.push(...t); return [vec(0), vec(1)].slice(0, t.length); },
    chat: async (req) => (isRewrite(req) ? rewriteReply : { content: 'Boil it [1].', thinking: '' }),
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'как сделать воду безопасной' }, () => {});
  assert.ok(embedded.includes('как сделать воду безопасной'));
  assert.ok(embedded.includes('boil water safety'));
});

// the repeat is recognised by the English fix prompt
const isFix = (req) => /problems with numbers and citations/.test(req.messages.at(-1).content);

test('engine: a number without a source is fixed by one repeat; the fixed answer is taken', async () => {
  const events = [];
  let chats = 0;
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req, opts) => {
      if (isRewrite(req)) return rewriteReply;
      chats += 1;
      if (isFix(req)) return { content: 'Boil water for one minute [1].', finish: 'stop', backend: 'openai', model: 'qwen' };
      opts?.onToken?.({ content: 'Take 500 mg [1].', thinking: '' });
      return { content: 'Take 500 mg [1].', thinking: '', finish: 'stop', backend: 'openai', model: 'qwen' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'How long to boil water?' }, (e) => events.push(e));
  const types = events.map((e) => e.type);
  assert.ok(events.some((e) => e.stage === 'fixing'));
  assert.strictEqual(chats, 2);
  assert.strictEqual(types.filter((t) => t === 'token').length, 1);
  assert.strictEqual(types.at(-1), 'done');
  const done = events.at(-1);
  assert.strictEqual(done.content, 'Boil water for one minute [1].');
  assert.deepStrictEqual(done.problems, []);
  assert.strictEqual(done.check, null);
  assert.deepStrictEqual(done.cited, [1]);
  assert.deepStrictEqual(events.find((e) => e.type === 'model'), { type: 'model', backend: 'openai', model: 'qwen' });
});

test('engine: a repeat that does not fix the number is not taken; the problems are shown', async () => {
  const events = [];
  let chats = 0;
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req) => {
      if (isRewrite(req)) return rewriteReply;
      chats += 1;
      return { content: 'Take 500 mg [1].', thinking: '', finish: 'stop' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'What dose?' }, (e) => events.push(e));
  assert.strictEqual(chats, 2);
  const done = events.at(-1);
  assert.strictEqual(done.type, 'done');
  assert.strictEqual(done.content, 'Take 500 mg [1].');
  assert.deepStrictEqual(done.problems.map((p) => [p.kind, p.quantity]), [['missing', '500 mg']]);
  assert.deepStrictEqual(done.check.lines, ['«500 mg» — not in source [1]']);
  assert.ok(!events.some((e) => e.type === 'error'));
});

test('engine: a failed repeat gives the first answer with its problems, not an error', async () => {
  const events = [];
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req) => {
      if (isRewrite(req)) return rewriteReply;
      if (isFix(req)) throw new Error('model is busy');
      return { content: 'Take 500 mg [1].', thinking: '', finish: 'stop' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'What dose?' }, (e) => events.push(e));
  assert.ok(!events.some((e) => e.type === 'error'));
  assert.strictEqual(events.at(-1).content, 'Take 500 mg [1].');
  assert.strictEqual(events.at(-1).problems.length, 1);
});

test('engine: a cancelled repeat gives the first answer, not an error', async () => {
  const events = [];
  const controller = new AbortController();
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req) => {
      if (isRewrite(req)) return rewriteReply;
      if (isFix(req)) { controller.abort(); throw new Error('aborted'); }
      return { content: 'Take 500 mg [1].', thinking: '', finish: 'stop' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'What dose?' }, (e) => events.push(e), controller.signal);
  assert.ok(!events.some((e) => e.type === 'error'));
  assert.strictEqual(events.at(-1).type, 'done');
  assert.strictEqual(events.at(-1).content, 'Take 500 mg [1].');
});

test('engine: a verify crash gives the answer with the note that numbers were not checked', async () => {
  const events = [];
  const original = verify.verifyAnswer;
  verify.verifyAnswer = () => { throw new Error('bug'); };
  try {
    const backend = {
      embed: async () => [vec(0)],
      chat: async (req) => (isRewrite(req) ? rewriteReply : { content: 'Boil it [1].', thinking: '', finish: 'stop' }),
    };
    const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
    await engine.ask({ question: 'How to boil water?' }, (e) => events.push(e));
  } finally {
    verify.verifyAnswer = original;
  }
  assert.ok(!events.some((e) => e.type === 'error'));
  assert.strictEqual(events.at(-1).content, 'Boil it [1].');
  assert.deepStrictEqual(events.at(-1).notes, ['numbers in the answer were not checked']);
});

test('engine: a photo of a mushroom gets the warning before the answer and in done', async () => {
  const events = [];
  const backend = {
    embed: async () => [vec(1)],
    chat: async (req) => {
      if (req.role === 'vision') return { content: 'A brown mushroom on the ground.\nKEYWORDS: mushroom, forest' };
      if (isRewrite(req)) return rewriteReply;
      return { content: 'Use the sun [1].', thinking: '', finish: 'stop' };
    },
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'what is this', image: 'BASE64' }, (e) => events.push(e));
  const w = events.findIndex((e) => e.type === 'warning');
  const m = events.findIndex((e) => e.type === 'model');
  assert.ok(w >= 0 && w < m);
  assert.match(events[w].text, /cannot show whether it is edible/);
  assert.strictEqual(events.at(-1).warning, events[w].text);
});

test('engine: a cut-off answer gets the note about the length', async () => {
  const events = [];
  const backend = {
    embed: async () => [vec(0)],
    chat: async (req) => (isRewrite(req) ? rewriteReply : { content: 'Boil it [1].', thinking: '', finish: 'length' }),
  };
  const engine = createEngine({ getLibrary: library, backend, getSettings: () => ({ topK: 8, num_ctx: 4096 }) });
  await engine.ask({ question: 'How to boil water?' }, (e) => events.push(e));
  assert.deepStrictEqual(events.at(-1).notes, ['the answer was cut off by length, some steps may be missing']);
});
