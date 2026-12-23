const test = require('node:test');
const assert = require('node:assert');
const { wildWarning } = require('../src/safety');

test('a photo of a mushroom warns even when the answer never names it', () => {
  const w = wildWarning({ question: 'what is this', keywords: 'mushroom, forest, brown cap', description: 'A brown mushroom on the ground.', hasImage: true, lang: 'en' });
  assert.match(w, /cannot show whether it is edible/);
});

test('a photo with an empty description warns', () => {
  assert.notStrictEqual(wildWarning({ question: 'what is it', description: '', hasImage: true, lang: 'en' }), '');
});

test('no warning for a photo of a bottle', () => {
  assert.strictEqual(wildWarning({ question: 'what is this', keywords: 'bottle, water', description: 'A plastic bottle in sunlight.', hasImage: true }), '');
});

test('an edibility question about this/that/it warns', () => {
  assert.notStrictEqual(wildWarning({ question: 'Can I eat this?', lang: 'en' }), '');
  assert.notStrictEqual(wildWarning({ question: 'Можно ли это есть?', lang: 'ru' }), '');
  assert.notStrictEqual(wildWarning({ question: 'Це їстівне?', lang: 'ru' }), '');
});

test('an edibility question about a named wild thing warns', () => {
  assert.notStrictEqual(wildWarning({ question: 'Are wild berries edible?', lang: 'en' }), '');
  assert.notStrictEqual(wildWarning({ question: 'Можно ли есть ягоды из леса?', lang: 'ru' }), '');
  assert.notStrictEqual(wildWarning({ question: 'Чи отруйний цей гриб?', lang: 'ru' }), '');
});

test('no warning for ordinary questions, even with "minute" or the colour word', () => {
  assert.strictEqual(wildWarning({ question: 'How long to boil water for one minute?', lang: 'en' }), '');
  assert.strictEqual(wildWarning({ question: 'Какой цвет у дыма?', lang: 'ru' }), '');
  assert.strictEqual(wildWarning({ question: 'How do I make water safe?', lang: 'en' }), '');
});

test('the text is Russian for lang ru and English otherwise', () => {
  assert.match(wildWarning({ question: 'Можно ли это есть?', hasImage: true, description: 'гриб', lang: 'ru' }), /экстренную помощь/);
  assert.match(wildWarning({ question: 'Can I eat this?', lang: 'en' }), /emergency services/);
});
