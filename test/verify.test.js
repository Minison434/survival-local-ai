const test = require('node:test');
const assert = require('node:assert');
const { verifyAnswer, cleanRefs, splitSentences, reportLines, fixPrompt } = require('../src/verify');

const kinds = (answer, sources) => verifyAnswer({ answer, sources }).problems.map((p) => p.kind);

test('cleanRefs: expands [1,2] and [1-3], drops numbers outside 1..count with the space before punctuation', () => {
  assert.strictEqual(cleanRefs('Boil [1,2].', 3), 'Boil [1][2].');
  assert.strictEqual(cleanRefs('Boil [1-3] now.', 3), 'Boil [1][2][3] now.');
  assert.strictEqual(cleanRefs('Boil it [7].', 3), 'Boil it.');
  assert.strictEqual(cleanRefs('Boil [7] and [2] water.', 3), 'Boil and [2] water.');
  assert.strictEqual(cleanRefs('see [not from the library]', 3), 'see [not from the library]');
});

test('splitSentences: by [.!?…] before an uppercase letter, refs after a mark stay with it, decimals kept', () => {
  assert.deepStrictEqual(splitSentences('Boil it [1]. Then cool.\nSecond line'), ['Boil it [1].', 'Then cool.', 'Second line']);
  assert.deepStrictEqual(splitSentences('Take 1.5 liters. Wait'), ['Take 1.5 liters.', 'Wait']);
  assert.deepStrictEqual(splitSentences('Done.[1] Next one.'), ['Done.[1]', 'Next one.']);
  assert.deepStrictEqual(splitSentences('1. Boil water'), ['1. Boil water']);
});

test('500 mg against a source with 250 mg is missing', () => {
  const r = verifyAnswer({ answer: 'Take 500 mg [1].', sources: ['Take 250 mg daily.'] });
  assert.deepStrictEqual(r.problems.map((p) => [p.kind, p.quantity, p.refs]), [['missing', '500 mg', [1]]]);
});

test('2 drops per liter against per gallon is missing', () => {
  assert.deepStrictEqual(kinds('Add 2 drops per liter [1].', ['Add 2 drops per gallon.']), ['missing']);
});

test('1 gallon against 3.8 L is ok', () => {
  assert.deepStrictEqual(kinds('Use 1 gallon [1].', ['Use 3.8 L.']), []);
});

test('100 °C against 212 °F is ok', () => {
  assert.deepStrictEqual(kinds('Water boils at 100 °C [1].', ['Water boils at 212 °F.']), []);
});

test('70 degrees without a scale against 70 °F is unverified', () => {
  assert.deepStrictEqual(kinds('Keep it at 70 degrees [1].', ['Keep it at 70 °F.']), ['unverified']);
});

test('boil one minute against the same minute is ok; five minutes is missing', () => {
  assert.deepStrictEqual(kinds('Кипятите 1 минуту [1].', ['Boil for one minute.']), []);
  assert.deepStrictEqual(kinds('Кипятите 5 минут [1].', ['Boil for one minute.']), ['missing']);
});

test('1,5 л against 1.5 liters is ok', () => {
  assert.deepStrictEqual(kinds('Нужно 1,5 л [1].', ['Need 1.5 liters.']), []);
});

test('a dose without a citation is uncited', () => {
  const r = verifyAnswer({ answer: 'Take 500 mg daily.', sources: ['Something else.'] });
  assert.deepStrictEqual(r.problems.map((p) => [p.kind, p.refs]), [['uncited', []]]);
});

test('[7] with 3 sources is removed, so the sentence is uncited', () => {
  const r = verifyAnswer({ answer: 'Take 2 tablets [7].', sources: ['a', 'b', 'c'] });
  assert.strictEqual(r.text, 'Take 2 tablets.');
  assert.deepStrictEqual(r.problems.map((p) => p.kind), ['uncited']);
});

test('3 times a day against twice a day is missing', () => {
  assert.deepStrictEqual(kinds('Принимайте 3 раза в день [1].', ['Take it twice a day.']), ['missing']);
});

test('4–6 hours against every 4 to 6 hours is ok', () => {
  assert.deepStrictEqual(kinds('Wait 4–6 часов [1].', ['Repeat every 4 to 6 hours.']), []);
});

test('year and list markers are not numbers to check', () => {
  assert.deepStrictEqual(verifyAnswer({ answer: '1. В 2020 году [1].', sources: ['Something.'] }).problems, []);
  assert.deepStrictEqual(verifyAnswer({ answer: '2) Wash hands [1].', sources: ['Wash hands.'] }).problems, []);
});

test('a bare number not in any cited source is unverified, one that is there is fine', () => {
  assert.deepStrictEqual(kinds('Step 9 is safe [1].', ['Step 3 here.']), ['unverified']);
  // Bare number confirmed only with the same word after it: the source must say "Step 3 is ..." too (was "Step 3 here.").
  assert.deepStrictEqual(kinds('Step 3 is safe [1].', ['Step 3 is here.']), []);
  assert.deepStrictEqual(kinds('Step 3 is safe [1].', ['Step 3 here.']), ['unverified']);
});

test('a single value that equals only an end of a source range is unverified', () => {
  assert.deepStrictEqual(kinds('Take 4 hours [1].', ['Every 4 to 6 hours.']), ['unverified']);
});

test('a range is ok when both ends are in the sources separately', () => {
  assert.deepStrictEqual(kinds('Take 4 to 6 hours [1][2].', ['Wait 4 hours.', 'Wait 6 hours.']), []);
});

test('the same number with a per-unit on one side only is unverified', () => {
  assert.deepStrictEqual(kinds('Use 2 drops per liter [1].', ['Use 2 drops.']), ['unverified']);
});

test('a number 10 percent off after conversion is unverified; 1 percent off is ok', () => {
  assert.deepStrictEqual(kinds('Use 1 gallon [1].', ['Use 3.5 L.']), ['unverified']);
  assert.deepStrictEqual(kinds('Use 1 gallon [1].', ['Use 3.79 L.']), []);
});

test('an ambiguous thousands number in Russian is unverified unless the same text is in the source', () => {
  assert.deepStrictEqual(kinds('Цена 1,000 мг [1].', ['Dose 250 мг.']), ['unverified']);
  assert.deepStrictEqual(kinds('Цена 1,000 мг [1].', ['Цена 1,000 мг.']), []);
});

test('reportLines: texts, order, dedup, cap at 12 plus «и ещё N»', () => {
  const r = verifyAnswer({ answer: 'Take 500 mg [1]. Take 3 g. Step 9 [1].', sources: ['250 mg'] });
  const rep = reportLines(r.problems, 'en');
  assert.strictEqual(rep.title, 'Answer check');
  assert.deepStrictEqual(rep.lines, ['«500 mg» — not in source [1]', '«3 g» — no source cited', '«9» — not verified']);
  const ru = reportLines(verifyAnswer({ answer: 'Принимайте 500 мг [1].', sources: ['250 мг'] }).problems, 'ru');
  assert.deepStrictEqual(ru.lines, ['«500 мг» — нет в источнике [1]']);
  const many = Array.from({ length: 15 }, (_, i) => ({ kind: 'uncited', quantity: `${i} mg`, refs: [], sentence: 's' }));
  many.push({ kind: 'uncited', quantity: '0 mg', refs: [], sentence: 's' });
  const capped = reportLines(many, 'ru');
  assert.strictEqual(capped.lines.length, 13);
  assert.strictEqual(capped.lines[12], 'и ещё 3');
  assert.strictEqual(reportLines([{ kind: 'unverified', quantity: 'x', refs: [], sentence: 's' }, { kind: 'unverified', quantity: 'x', refs: [], sentence: 's' }], 'en').lines.length, 1);
});

test('fixPrompt: lists missing and uncited with reasons and asks for a rewrite from the cited sources only', () => {
  const r = verifyAnswer({ answer: 'Take 500 mg [1]. Take 3 g.', sources: ['250 mg'] });
  const p = fixPrompt(r.problems);
  assert.match(p, /"500 mg" in the sentence "Take 500 mg \[1\]\."/);
  assert.match(p, /"3 g" .* no SOURCE is cited/);
  assert.match(p, /Do not invent anything/);
  assert.match(p, /SOURCES/);
});

test('a plain answer with no numbers has no problems', () => {
  const r = verifyAnswer({ answer: 'Boil water and cover it [1].', sources: ['Boil water.'] });
  assert.deepStrictEqual(r.problems, []);
  assert.strictEqual(r.text, 'Boil water and cover it [1].');
});

test('x3 / x2 / q6h / q4-6h numbers are checked, not masked away', () => {
  assert.deepStrictEqual(kinds('Take 500 mg x3 a day [1].', ['Take 500 mg x3 a day.']), []);
  assert.deepStrictEqual(kinds('Take 500 mg x3 a day [1].', ['Take 500 mg a day.']), ['unverified', 'unverified']);
  assert.deepStrictEqual(kinds('Dose x2 daily [1].', ['Dose x2 daily.']), []);
  assert.deepStrictEqual(kinds('Dose x2 daily [1].', ['Dose daily.']), ['unverified']);
  assert.deepStrictEqual(kinds('Give q6h [1].', ['Give q6h.']), []);
  assert.deepStrictEqual(kinds('Give q6h [1].', ['Give daily.']), ['missing']);
  assert.deepStrictEqual(kinds('Dose q4-6h [1].', ['Dose every 2 hours.']), ['missing']);
  assert.deepStrictEqual(kinds('Dose q4-6h [1].', ['Dose q4-6h.']), []);
});

test('H2O, CO2, E-1, B12 stay non-numbers', () => {
  assert.deepStrictEqual(kinds('Water H2O and CO2 and E-1 and B12 [1].', ['Water.']), []);
});

test('numbers of headings and list items are not numbers of the answer', () => {
  const answer = '### 1. Stop the cold [1]\n**2)** Call for help [1]\n3. Wait [1]\n#### 4. Dose: 7 mg [1]\n-5.5 °C outside [1]';
  const r = verifyAnswer({ answer, sources: ['Stop the cold. It was -5.5 °C outside. Dose: 9 mg.'] });
  assert.deepStrictEqual(r.problems.map((p) => p.quantity), ['7 mg']);
});
