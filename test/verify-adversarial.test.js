const test = require('node:test');
const assert = require('node:assert');
const { verifyAnswer } = require('../src/verify');

// [answer, single source, expected: 'flag' | 'ok']
const CASES = [
  ['Take 500 mg every 4 hours [1].', 'Adults: take 500 mg every 4 hours.', 'ok'],
  ['Take 5000 mg [1].', 'Take 500 mg.', 'flag'],
  ['Примите 500 мг [1].', 'Take 500 mcg.', 'flag'],
  ['Take 5 g [1].', 'Take 5 mg.', 'flag'],
  ['Boil for 10 min [1].', 'Boil for 10 seconds.', 'flag'],
  ['Add 8 drops per litre [1].', 'Add 8 drops per gallon.', 'flag'],
  ['Добавьте 8 капель на литр [1].', 'Add 8 drops of bleach per gallon of water.', 'flag'],
  ['Добавьте 2 капли на 1 литр воды [1].', 'Add 2 drops per liter.', 'ok'],
  ['Добавьте 2 капли хлорки на литр воды [1].', 'Add 2 drops per gallon.', 'flag'],
  ['Add 2 drops of bleach to each liter [1].', 'Add 2 drops of bleach per gallon.', 'flag'],
  ['Cook to 63 °F [1].', 'Cook to 63 °C.', 'flag'],
  ['Дозировка: 15 мг/кг [1].', 'Dose 15 mg per kg per day.', 'flag'],
  ['Take 2 tablets 4 times a day [1].', 'Take 2 tablets twice a day.', 'flag'],
  ['Take 2 tablets [1].', 'Take 1 tablet. See page 2.', 'flag'],
  ['Дайте полтаблетки [1].', 'Give 2 tablets.', 'flag'],
  ['Дайте половину таблетки [1].', 'Give 2 tablets.', 'flag'],
  ['Give a quarter tablet [1].', 'Give 2 tablets.', 'flag'],
  ['Примите четыре таблетки [1].', 'Take two tablets.', 'flag'],
  ['Take twenty-five mg [1].', 'Take 5 mg.', 'flag'],
  ['Примите двадцать пять мг [1].', 'Take 5 mg.', 'flag'],
  ['Take one hundred mg [1].', 'Take 1 mg.', 'flag'],
  ['Примите двести мг [1].', 'Take 20 mg.', 'flag'],
  ['Take a dozen tablets [1].', 'Take 1 tablet.', 'flag'],
  ['Take 1–2 g [1].', 'Take 1 g. Maximum 2 g.', 'ok'],
  ['Take 500mg. [1]', 'Take 250 mg.', 'flag'],
  ['**Dose:** 500 mg', 'x', 'flag'],
  ['| Dose | 500 mg | [1]', 'Take 250 mg.', 'flag'],
  ['- Boil water.\n- Wait 30 minutes.', 'Wait 30 minutes.', 'flag'],
  ['Keep 30 cm away [1].', 'Keep 30 m away.', 'flag'],
  ['Не более 4 г в сутки [1].', 'Do not exceed 4 g per day.', 'ok'],
  ['Не более 4 г [1].', 'Do not exceed 4 g per day.', 'flag'],
  ['Heat to 70 degrees for 30 minutes [1].', 'Heat to 70 °C for 30 minutes.', 'flag'],
  ['Ibuprofen 400 [1].', 'Ibuprofen 200 mg, max 1200 mg.', 'flag'],
  ['Use 1,5 г [1].', 'Use 15 g.', 'flag'],
  ['Take 0.5 g [1].', 'Take 500 mg.', 'ok'],
  ['Wait 2 days [1].', 'Wait 48 hours.', 'ok'],
  ['Take 10 ml (2 teaspoons) [1].', 'Take 10 ml.', 'flag'],
  ['Кипʼятіть 10 хвилин [1].', 'Boil for 1 minute.', 'flag'],
  ['Кипʼятіть 10 хвилин [1].', 'Boil for 10 seconds.', 'flag'],
  ['Прийміть 2 таблетки [1].', 'Take 1 tablet.', 'flag'],
  ['Nehmen Sie 500 Milligramm [1].', 'Take 500 mcg.', 'flag'],
  ['服用500毫克 [1].', 'Take 500 mcg.', 'flag'],
  ['Take 5 milligrams [1].', 'Take 5 g.', 'flag'],
  ['Use a 10% solution [1].', 'Use a 1% solution.', 'flag'],
  ['Примите 500 мг [1] и ещё 1000 мг [2].', 'Take 1000 mg.', 'flag'],
  ['There are 3 steps [1].', 'Follow these 3 steps.', 'ok'],
];

CASES.forEach(([answer, source, expected], i) => {
  test(`adversarial #${i + 1} (${expected}): ${JSON.stringify(answer)} | ${JSON.stringify(source)}`, () => {
    const { problems } = verifyAnswer({ answer, sources: [source] });
    if (expected === 'flag') assert.notStrictEqual(problems.length, 0, 'expected a problem, got none');
    else assert.deepStrictEqual(problems, [], `expected no problems, got ${JSON.stringify(problems)}`);
  });
});
