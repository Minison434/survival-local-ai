const test = require('node:test');
const assert = require('node:assert');
const { parseQuantities } = require('../src/quantities');

const q1 = (text) => {
  const r = parseQuantities(text).quantities;
  assert.strictEqual(r.length, 1, `one quantity in ${JSON.stringify(text)}, got ${JSON.stringify(r)}`);
  return r[0];
};

test('numbers: integers, decimal point and comma, thousands, spaces, fractions', () => {
  assert.deepStrictEqual(q1('Take 500 mg').values, [500]);
  assert.deepStrictEqual(q1('1.5 liters').values, [1.5]);
  assert.deepStrictEqual(q1('1,5 л').values, [1.5]);
  assert.deepStrictEqual(q1('1,000 mg').values, [1000]);
  assert.strictEqual(q1('1,000 mg').ambiguous, false);
  assert.strictEqual(q1('Цена 1,000 мг').ambiguous, true);
  assert.deepStrictEqual(q1('0,500 mg').values, [0.5]);
  assert.deepStrictEqual(q1('1 000 mg').values, [1000]);
  assert.deepStrictEqual(q1('1/2 cup').values, [0.5]);
  assert.deepStrictEqual(q1('1 1/2 cups').values, [1.5]);
  assert.deepStrictEqual(q1('½ cup').values, [0.5]);
  assert.deepStrictEqual(q1('¼ cup').values, [0.25]);
  assert.deepStrictEqual(q1('¾ cup').values, [0.75]);
  assert.deepStrictEqual(q1('1½ tsp').values, [1.5]);
  assert.deepStrictEqual(q1('2 с половиной таблетки').values, [2.5]);
  assert.deepStrictEqual(q1('-5 °C').values, [-5]);
});

test('ranges: dash, en dash, "to", "от ... до"', () => {
  assert.deepStrictEqual(q1('5-10 mg').values, [5, 10]);
  assert.deepStrictEqual(q1('5–10 mg').values, [5, 10]);
  assert.deepStrictEqual(q1('5 to 10 mg').values, [5, 10]);
  assert.deepStrictEqual(q1('от 5 до 10 мг').values, [5, 10]);
  assert.deepStrictEqual(q1('4–6 часов').values, [4, 6]);
  assert.strictEqual(q1('4–6 часов').unit, 'h');
});

test('number words only before a unit; contexts for one minute or hour', () => {
  assert.deepStrictEqual(q1('boil for one minute').values, [1]);
  assert.strictEqual(q1('boil for one minute').unit, 'min');
  assert.deepStrictEqual(q1('one tablet').values, [1]);
  assert.deepStrictEqual(q1('half an hour').values, [0.5]);
  assert.deepStrictEqual(q1('полтора литра').values, [1.5]);
  assert.deepStrictEqual(q1('полчаса').values, [0.5]);
  assert.deepStrictEqual(q1('пол-литра').values, [0.5]);
  assert.deepStrictEqual(q1('wait a minute').values, [1]);
  assert.deepStrictEqual(q1('Кипятите минуту').values, [1]);
  assert.strictEqual(q1('Кипятите минуту').unit, 'min');
  assert.deepStrictEqual(q1('на минуту').values, [1]);
  assert.deepStrictEqual(q1('через час').values, [1]);
  assert.strictEqual(q1('через час').unit, 'h');
  assert.deepStrictEqual(q1('в течение часа').values, [1]);
  assert.strictEqual(parseQuantities('one of them').quantities.length, 0);
});

test('units: mass, volume, household, temperature, time, percent, length, electric', () => {
  assert.strictEqual(q1('25 мкг').dim, 'mass');
  assert.strictEqual(q1('2 kg').unit, 'kg');
  assert.strictEqual(q1('1 gallon').dim, 'volume');
  assert.strictEqual(q1('2 ст. л.').unit, 'tbsp');
  assert.strictEqual(q1('1 ч. л. соли').unit, 'tsp');
  assert.strictEqual(q1('2 drops').dim, 'drop');
  assert.strictEqual(q1('2 таблетки').dim, 'tablet');
  assert.strictEqual(q1('1 cup').dim, 'cup');
  assert.strictEqual(q1('2 IU').dim, 'iu');
  assert.strictEqual(q1('100 °C').unit, 'C');
  assert.strictEqual(q1('212 °F').unit, 'F');
  assert.strictEqual(q1('70 градусов').unit, 'deg');
  assert.strictEqual(q1('70 degrees').unit, 'deg');
  assert.strictEqual(q1('6 hours').dim, 'time');
  assert.strictEqual(q1('2 недели').unit, 'week');
  assert.strictEqual(q1('10 %').dim, 'conc');
  assert.strictEqual(q1('5 mm').dim, 'length');
  assert.strictEqual(q1('2 inches').unit, 'inch');
  assert.strictEqual(q1('5 V').unit, 'V');
  assert.strictEqual(q1('12 В').unit, 'V');
  assert.strictEqual(q1('4 A').unit, 'A');
  assert.strictEqual(q1('2 kW').unit, 'kW');
  assert.strictEqual(q1('3 Ah').unit, 'Ah');
});

test('single letters of electric and temperature units are case-sensitive', () => {
  assert.strictEqual(parseQuantities('take 5 a day').quantities.length, 0);
  assert.strictEqual(parseQuantities('5 v of water').quantities.length, 0);
});

test('per units: slash, per, a/each, на, в, daily, several in a row', () => {
  const d = q1('3 times a day');
  assert.deepStrictEqual(d.per, [{ unit: 'day', dim: 'time' }]);
  assert.deepStrictEqual(q1('2 drops per liter').per, [{ unit: 'l', dim: 'volume' }]);
  assert.deepStrictEqual(q1('2 drops/L').per, [{ unit: 'l', dim: 'volume' }]);
  assert.deepStrictEqual(q1('2 drops each gallon').per, [{ unit: 'gallon', dim: 'volume' }]);
  assert.deepStrictEqual(q1('2 таблетки на 1 литр').per, [{ unit: 'l', dim: 'volume' }]);
  assert.deepStrictEqual(q1('2 таблетки в день').per, [{ unit: 'day', dim: 'time' }]);
  assert.deepStrictEqual(q1('3 times daily').per, [{ unit: 'day', dim: 'time' }]);
  assert.deepStrictEqual(q1('500 mg/kg/day').per, [{ unit: 'kg', dim: 'mass' }, { unit: 'day', dim: 'time' }]);
  assert.deepStrictEqual(q1('50 mg per kg per day').per.length, 2);
  assert.strictEqual(q1('3 раза в день').dim, 'times');
  assert.deepStrictEqual(q1('3 раза в день').per, [{ unit: 'day', dim: 'time' }]);
});

test('на N литров (N not 1) is a separate quantity, not a per-unit', () => {
  const r = parseQuantities('2 капли на 5 литров воды').quantities;
  assert.strictEqual(r.length, 2);
  assert.deepStrictEqual(r[0].per, []);
  assert.deepStrictEqual(r[1].values, [5]);
  assert.strictEqual(r[1].unit, 'l');
});

test('bare numbers: not refs, list markers, letter-glued digits, years', () => {
  assert.deepStrictEqual(parseQuantities('Step 3 is done [1][2]').bare.map((b) => b.value), [3]);
  assert.deepStrictEqual(parseQuantities('[1] [2-3] [12]').bare, []);
  assert.deepStrictEqual(parseQuantities('1. Boil water').bare, []);
  assert.deepStrictEqual(parseQuantities('2) Wash hands').bare, []);
  assert.deepStrictEqual(parseQuantities('H2O and CO2 and E-1').bare, []);
  assert.deepStrictEqual(parseQuantities('в 2020 году').bare, []);
  assert.deepStrictEqual(parseQuantities('2020 г.').quantities, []);
  assert.deepStrictEqual(parseQuantities('2020 г.').bare, []);
  assert.deepStrictEqual(parseQuantities('step 9 here').bare.map((b) => b.value), [9]);
});
