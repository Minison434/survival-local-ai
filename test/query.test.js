const test = require('node:test');
const assert = require('node:assert');
const { rewriteQuery, guessTitles, parseRewrite, REWRITE_SYSTEM } = require('../src/query');

const reply = (content) => ({ backend: { chat: async () => ({ content }) } });

test('a clean JSON reply: queries and titles', async () => {
  const r = await rewriteQuery({ ...reply('{"queries":["purify water by boiling"],"titles":["Water purification","Boiling"]}'), question: 'как очистить воду', num_ctx: 4096 });
  assert.deepStrictEqual(r, { ok: true, queries: ['purify water by boiling'], titles: ['Water purification', 'Boiling'] });
});

test('JSON in a code fence with text around it', async () => {
  const text = 'Sure, here it is:\n```json\n{"queries": ["snake bite first aid", "  "], "titles": ["Snakebite"]}\n```\nHope it helps.';
  const r = await rewriteQuery({ ...reply(text), question: 'укус змеи' });
  assert.deepStrictEqual(r, { ok: true, queries: ['snake bite first aid'], titles: ['Snakebite'] });
});

test('limits: at most 3 queries (200 chars), 5 titles (100 chars); empty strings dropped', () => {
  const long = 'x'.repeat(300);
  const r = parseRewrite(JSON.stringify({ queries: [long, 'b', 'c', 'd', ''], titles: ['1', '2', '3', '4', '5', '6', 7] }));
  assert.strictEqual(r.queries.length, 3);
  assert.strictEqual(r.queries[0].length, 200);
  assert.deepStrictEqual(r.titles, ['1', '2', '3', '4', '5']);
});

test('braces inside strings do not confuse the object finder', () => {
  const r = parseRewrite('{"queries": ["curly {brace} test"], "titles": []}');
  assert.deepStrictEqual(r.queries, ['curly {brace} test']);
});

test('garbage, no queries or a non-object: fallback to the question and guessed titles', async () => {
  for (const text of ['I cannot help with that.', '{"titles": ["Fire"]}', '{"queries": []}', '{not json}', '']) {
    const r = await rewriteQuery({ ...reply(text), question: 'How to start a fire in rain' });
    assert.strictEqual(r.ok, false, text);
    assert.deepStrictEqual(r.queries, ['How to start a fire in rain'], text);
    assert.deepStrictEqual(r.titles, guessTitles('How to start a fire in rain'), text);
  }
});

test('a backend error or a timeout falls back, it does not throw', async () => {
  const backend = { chat: async () => { throw new Error('Ollama is off'); } };
  const r = await rewriteQuery({ backend, question: 'water filter', num_ctx: 4096 });
  assert.deepStrictEqual(r, { ok: false, queries: ['water filter'], titles: guessTitles('water filter') });
});

test('a cancelled user signal is thrown, not replaced by the fallback', async () => {
  const controller = new AbortController();
  const backend = {
    chat: async (req) => {
      controller.abort();
      throw new Error('aborted by the user');
    },
  };
  await assert.rejects(rewriteQuery({ backend, question: 'water', signal: controller.signal }), /aborted by the user/);
});

test('the request: rewrite system message, recent history cut to 4 messages and 300 chars, no thinking, temperature 0', async () => {
  let seen = null;
  const backend = { chat: async (req) => { seen = req; return { content: '{"queries":["q"]}' }; } };
  const history = [
    { role: 'user', content: 'old' },
    { role: 'assistant', content: 'a'.repeat(400) },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: 'c' },
    { role: 'user', content: 'd' },
  ];
  await rewriteQuery({ backend, question: 'and now?', history, num_ctx: 2048 });
  assert.strictEqual(seen.role, 'chat');
  assert.strictEqual(seen.think, false);
  assert.strictEqual(seen.options.temperature, 0);
  assert.strictEqual(seen.options.num_ctx, 2048);
  assert.strictEqual(seen.messages[0].content, REWRITE_SYSTEM);
  const user = seen.messages[1].content;
  assert.ok(!user.includes('old'));
  assert.ok(user.includes(`assistant: ${'a'.repeat(300)}`));
  assert.ok(!user.includes('a'.repeat(301)));
  assert.match(user, /Question: and now\?$/);
  assert.ok(seen.signal instanceof AbortSignal);
});

test('guessTitles: neighbouring pairs first, then single words, at most 6, stop words skipped', () => {
  const t = guessTitles('What is activated charcoal used for in water filters?');
  assert.strictEqual(t[0], 'activated charcoal');
  assert.ok(t.includes('water filters'));
  assert.ok(!t.some((x) => /\b(what|for|the|is)\b/i.test(x)));
  assert.ok(guessTitles('one two three four five six seven eight nine ten').length <= 6);
  assert.deepStrictEqual(guessTitles('как это'), []);
});
