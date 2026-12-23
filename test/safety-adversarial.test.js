const test = require('node:test');
const assert = require('node:assert');
const { wildWarning } = require('../src/safety');

const WARN = [
  { question: 'Можно ли есть эти ягоды?' },
  { question: 'can I eat it?' },
  { question: 'Это съедобно?' },
  { question: 'Is this mushroom safe?' },
  { question: 'Чи можна це їсти?' },
  { question: 'Можно ли взять эту змею в руки?' },
  { question: 'Можно ли гладить лисицу?' },
  { question: 'Я нашел ягоду, ее едят?' },
  { question: 'Что это за гриб, пожарить можно?' },
  { question: 'what is this', hasImage: true, description: 'red berries on a bush' },
  { question: 'что это?', hasImage: true, description: 'A small red fruit on a shrub' },
  { question: 'what is this', hasImage: true, description: 'A toadstool with white gills' },
];

const SILENT = [
  { question: 'Как починить генератор?', hasImage: true, description: 'a petrol generator' },
  { question: 'how long to boil water' },
  { question: 'Как обеззаразить воду, чтобы можно было пить?' },
];

WARN.forEach((c, i) => {
  test(`safety adversarial #${i + 1}: warns for ${JSON.stringify(c)}`, () => {
    assert.notStrictEqual(wildWarning({ lang: 'ru', ...c }), '');
  });
});

SILENT.forEach((c, i) => {
  test(`safety adversarial silent #${i + 1}: no warning for ${JSON.stringify(c)}`, () => {
    assert.strictEqual(wildWarning({ lang: 'ru', ...c }), '');
  });
});
