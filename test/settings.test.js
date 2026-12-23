const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { defaults, normalize, load, save } = require('../src/settings');

test('defaults are valid and stable', () => {
  assert.deepStrictEqual(normalize(defaults()), defaults());
});

test('bad values fall back, numbers are clamped, model names are checked', () => {
  const v = normalize({ chatModel: 'a b; rm -rf', visionModel: ' gemma4:12b ', topK: 999, num_ctx: 'big', gpuIndexing: 'yes', extra: 1 });
  assert.strictEqual(v.chatModel, defaults().chatModel);
  assert.strictEqual(v.visionModel, 'gemma4:12b');
  assert.strictEqual(v.topK, 16);
  assert.strictEqual(v.num_ctx, defaults().num_ctx);
  assert.strictEqual(v.gpuIndexing, false);
  assert.ok(!('extra' in v));
  assert.deepStrictEqual(normalize(null), defaults());
});

test('save and load; a missing or broken file gives the defaults', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sla-'));
  const f = path.join(dir, 'sub', 'settings.json');
  assert.deepStrictEqual(load(f), defaults());
  save(f, { topK: 5, gpuIndexing: true });
  assert.strictEqual(load(f).topK, 5);
  assert.strictEqual(load(f).gpuIndexing, true);
  fs.writeFileSync(f, '{ not json');
  assert.deepStrictEqual(load(f), defaults());
});

test('server addresses: only http/https on this computer, no login, no trailing slash', () => {
  const ok = normalize({ serverUrl: 'http://127.0.0.1:8080/v1/' });
  assert.strictEqual(ok.serverUrl, 'http://127.0.0.1:8080/v1');
  assert.strictEqual(normalize({ serverUrl: 'http://localhost:9000/v1' }).serverUrl, 'http://localhost:9000/v1');
  assert.strictEqual(normalize({ serverUrl: 'http://[::1]:8080/v1' }).serverUrl, 'http://[::1]:8080/v1');
  for (const bad of ['http://192.0.2.5:8080/v1', 'https://example.com/v1', 'ftp://127.0.0.1/x', 'http://user:pw@127.0.0.1:8080', 'not a url', 42]) {
    assert.strictEqual(normalize({ serverUrl: bad }).serverUrl, defaults().serverUrl, String(bad));
  }
  assert.strictEqual(normalize({ embedUrl: '' }).embedUrl, '');
  assert.strictEqual(normalize({ embedUrl: 'http://127.0.0.1:8081/v1' }).embedUrl, 'http://127.0.0.1:8081/v1');
  assert.strictEqual(normalize({ embedUrl: 'http://198.51.100.2:8081' }).embedUrl, '');
  assert.strictEqual(normalize({ serverUrl: '' }).serverUrl, defaults().serverUrl);
});

test('choice values: only the listed options', () => {
  assert.strictEqual(defaults().backend, 'auto');
  assert.strictEqual(normalize({ backend: 'openai' }).backend, 'openai');
  assert.strictEqual(normalize({ backend: 'ollama' }).backend, 'ollama');
  assert.strictEqual(normalize({ backend: 'rm' }).backend, 'auto');
});

test('model names: llama-server and Strata names with + and dots, empty allowed for answer and photo models', () => {
  assert.strictEqual(normalize({ chatModel: 'Qwen3-30B-A3B-Q4_K_M.gguf' }).chatModel, 'Qwen3-30B-A3B-Q4_K_M.gguf');
  assert.strictEqual(normalize({ chatModel: 'model+extra' }).chatModel, 'model+extra');
  assert.strictEqual(normalize({ chatModel: 'x'.repeat(200) }).chatModel, 'x'.repeat(200));
  assert.strictEqual(normalize({ chatModel: 'x'.repeat(201) }).chatModel, '');
  assert.strictEqual(normalize({ chatModel: '' }).chatModel, '');
  assert.strictEqual(normalize({ visionModel: '' }).visionModel, '');
  assert.strictEqual(normalize({ embedModel: '' }).embedModel, 'bge-m3');
});
