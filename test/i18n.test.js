const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { DICT, resolveLang, t } = require('../src/renderer/i18n');
const { SCHEMA } = require('../src/settings');

const RENDERER = path.join(__dirname, '..', 'src', 'renderer');
const html = fs.readFileSync(path.join(RENDERER, 'index.html'), 'utf8');
const js = fs.readFileSync(path.join(RENDERER, 'renderer.js'), 'utf8');
const CYRILLIC = /[\u0400-\u04FF]/;

test('en and ru have the same keys and no empty texts', () => {
  const en = Object.keys(DICT.en).sort();
  const ru = Object.keys(DICT.ru).sort();
  assert.deepStrictEqual(ru, en);
  for (const lang of ['en', 'ru']) {
    for (const [k, v] of Object.entries(DICT[lang])) assert.ok(String(v).trim() !== '', `${lang} ${k} is empty`);
  }
});

test('every data-i18n, data-i18n-placeholder and data-i18n-title in index.html is in both dictionaries', () => {
  const keys = new Set([...html.matchAll(/data-i18n(?:-placeholder|-title)?="([^"]+)"/g)].map((m) => m[1]));
  assert.ok(keys.size >= 20, 'index.html should have many translated nodes');
  for (const k of keys) {
    assert.ok(k in DICT.en, `en misses ${k}`);
    assert.ok(k in DICT.ru, `ru misses ${k}`);
  }
});

test('every literal t(\'...\') in renderer.js is in both dictionaries', () => {
  const keys = new Set([...js.matchAll(/\bt\('([^']+)'/g)].map((m) => m[1]));
  assert.ok(keys.size > 40, 'renderer.js should call t() many times');
  for (const k of keys) {
    assert.ok(k in DICT.en, `en misses ${k}`);
    assert.ok(k in DICT.ru, `ru misses ${k}`);
  }
});

test('keys kept in constants in renderer.js (examples, stages) are in both dictionaries', () => {
  const keys = new Set([...js.matchAll(/'((?:ex|stage)\.[\w.]+)'/g)].map((m) => m[1]));
  assert.ok(keys.size >= 10);
  for (const k of keys) {
    assert.ok(k in DICT.en, `en misses ${k}`);
    assert.ok(k in DICT.ru, `ru misses ${k}`);
  }
});

test('every setting in SCHEMA has a translated title and description; choice options too', () => {
  for (const s of SCHEMA) {
    for (const lang of ['en', 'ru']) {
      assert.ok(DICT[lang][`set.${s.key}.title`], `${lang} no title for ${s.key}`);
      assert.ok(DICT[lang][`set.${s.key}.desc`], `${lang} no description for ${s.key}`);
      for (const o of s.options || []) {
        assert.ok(DICT[lang][`set.${s.key}.opt.${o}`], `${lang} no option ${o} for ${s.key}`);
      }
    }
  }
});

test('no Cyrillic letters in renderer.js and index.html', () => {
  const lineOf = (src) => src.split('\n').find((l) => CYRILLIC.test(l));
  assert.ok(!CYRILLIC.test(js), `renderer.js has Cyrillic: ${CYRILLIC.test(js) && lineOf(js)}`);
  assert.ok(!CYRILLIC.test(html), `index.html has Cyrillic: ${CYRILLIC.test(html) && lineOf(html)}`);
});

test('the word "проверено"/"checked"/"verified" is not used as an answer rating in the window texts', () => {
  for (const lang of ['en', 'ru']) {
    for (const v of Object.values(DICT[lang])) {
      assert.ok(!/проверено|\bverified\b|(?<!not )\bchecked\b/i.test(v), `${lang}: ${v}`);
    }
  }
});

test('resolveLang: auto follows the browser language, explicit values win', () => {
  assert.strictEqual(resolveLang('auto', 'ru-RU'), 'ru');
  assert.strictEqual(resolveLang('auto', 'ru'), 'ru');
  assert.strictEqual(resolveLang('auto', 'en-US'), 'en');
  assert.strictEqual(resolveLang('auto', 'uk-UA'), 'en');
  assert.strictEqual(resolveLang(undefined, undefined), 'en');
  assert.strictEqual(resolveLang('en', 'ru-RU'), 'en');
  assert.strictEqual(resolveLang('ru', 'en-US'), 'ru');
});

test('t: fills {vars}, falls back to English, then to the key itself', () => {
  assert.strictEqual(t('ru', 'status.server', { model: 'gemma' }), 'Сервер (llama-server/Strata): gemma');
  assert.strictEqual(t('en', 'status.ollama', { model: 'x' }), 'Ollama: x');
  assert.strictEqual(t('ru', 'no.such.key'), 'no.such.key');
  assert.strictEqual(t('en', 'status.error'), 'Error: {error}');
});
