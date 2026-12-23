// Numbers with units in a text: quantities (values, unit, per-units) and bare numbers. Used by verify.js.

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const sortLong = (arr) => [...arr].sort((a, b) => b.length - a.length);

// [id, dim, factor to the base unit of its dim, forms]. Single-letter electric and temperature forms are case-sensitive (STRICT).
const DEFS = [
  ['mcg', 'mass', 1e-6, ['mikrogramm', 'mikrogramme', '微克', 'mcg', 'µg', 'μg', 'мкг', 'microgram', 'micrograms', 'микрограмм', 'микрограмма', 'микрограммов']],
  ['mg', 'mass', 1e-3, ['milligramm', 'milligramme', '毫克', 'міліграм', 'міліграма', 'міліграмів', 'mg', 'мг', 'milligram', 'milligrams', 'миллиграмм', 'миллиграмма', 'миллиграммов']],
  ['g', 'mass', 1, ['gramm', 'gramme', '克', 'грам', 'грама', 'грамів', 'g', 'г', 'г.', 'гр', 'гр.', 'gram', 'grams', 'gramme', 'grammes', 'грамм', 'грамма', 'граммов', 'граммы']],
  ['kg', 'mass', 1e3, ['kilogramm', '千克', '公斤', 'кілограм', 'кілограма', 'кілограмів', 'kg', 'кг', 'kilogram', 'kilograms', 'килограмм', 'килограмма', 'килограммов']],
  ['lb', 'mass', 453.59237, ['lb', 'lbs', 'pound', 'pounds', 'фунт', 'фунта', 'фунтов']],
  ['oz', 'mass', 28.349523125, ['oz', 'ounce', 'ounces', 'унция', 'унции', 'унций']],
  ['ml', 'volume', 1, ['毫升', 'мілілітр', 'мілілітра', 'мілілітрів', 'ml', 'мл', 'cc', 'milliliter', 'milliliters', 'millilitre', 'millilitres', 'миллилитр', 'миллилитра', 'миллилитров']],
  ['l', 'volume', 1000, ['升', 'літр', 'літра', 'літрів', 'літрі', 'l', 'л', 'liter', 'liters', 'litre', 'litres', 'литр', 'литра', 'литров', 'литре', 'литру']],
  ['tsp', 'volume', 4.93, ['tsp', 'tsp.', 'teaspoon', 'teaspoons', 'ч. л.', 'ч.л.', 'чайная ложка', 'чайной ложки', 'чайную ложку', 'чайные ложки', 'чайных ложек', 'чайной ложке']],
  ['tbsp', 'volume', 14.79, ['tbsp', 'tbsp.', 'tablespoon', 'tablespoons', 'ст. л.', 'ст.л.', 'столовая ложка', 'столовой ложки', 'столовую ложку', 'столовые ложки', 'столовых ложек', 'столовой ложке']],
  ['quart', 'volume', 946.35, ['quart', 'quarts', 'qt']],
  ['gallon', 'volume', 3785.41, ['gallon', 'gallons', 'gal', 'галлон', 'галлона', 'галлонов']],
  ['drop', 'drop', 1, ['tropfen', '滴', 'крапля', 'краплі', 'крапель', 'краплю', 'краплях', 'drop', 'drops', 'капля', 'капли', 'капель', 'каплю', 'капле', 'каплях']],
  ['tablet', 'tablet', 1, ['tablette', 'tabletten', '片', 'tablet', 'tablets', 'tab', 'tabs', 'pill', 'pills', 'таблетка', 'таблетки', 'таблеток', 'таблетку', 'таблетке']],
  ['capsule', 'capsule', 1, ['kapsel', 'kapseln', '粒', 'capsule', 'capsules', 'капсула', 'капсулы', 'капсул', 'капсулу', 'капсуле']],
  ['cup', 'cup', 1, ['cup', 'cups', 'чашка', 'чашки', 'чашек', 'чашку', 'чашке']],
  ['glass', 'glass', 1, ['glass', 'glasses', 'стакан', 'стакана', 'стаканов', 'стакане', 'стакану']],
  ['spoon', 'spoon', 1, ['spoon', 'spoons', 'ложка', 'ложки', 'ложек', 'ложку', 'ложке']],
  ['sachet', 'sachet', 1, ['sachet', 'sachets', 'пакетик', 'пакетика', 'пакетиков', 'пакетики']],
  ['iu', 'iu', 1, ['IU', 'МЕ', 'international unit', 'international units']],
  ['times', 'times', 1, ['times', 'раз', 'раза']],
  ['sec', 'time', 1, ['sekunde', 'sekunden', '秒', 'секунди', 'sec', 'secs', 'second', 'seconds', 'сек', 'сек.', 'секунда', 'секунды', 'секунд', 'секунду', 'секунде']],
  ['min', 'time', 60, ['minuten', '分钟', '分', 'хвилина', 'хвилини', 'хвилин', 'хвилину', 'хвилині', 'хвилинах', 'min', 'mins', 'minute', 'minutes', 'мин', 'мин.', 'минута', 'минуты', 'минут', 'минуту']],
  ['h', 'time', 3600, ['stunde', 'stunden', '小时', 'годин', 'година', 'години', 'годину', 'годині', 'годинах', 'h', 'hr', 'hrs', 'hour', 'hours', 'ч', 'ч.', 'час', 'часа', 'часов', 'часу', 'часе']],
  ['day', 'time', 86400, ['tag', 'tage', '天', 'днів', 'дні', 'добу', 'доби', 'доба', 'діб', 'day', 'days', 'сутки', 'суток', 'сутках', 'день', 'дня', 'дней', 'дн', 'дн.']],
  ['week', 'time', 604800, ['woche', 'wochen', 'тиждень', 'тижня', 'тижні', 'тижнів', 'тиждню', 'week', 'weeks', 'неделя', 'недели', 'недель', 'неделю', 'неделе']],
  ['month', 'time', 2629800, ['monat', 'monate', 'month', 'months', 'месяц', 'месяца', 'месяцев', 'месяцу', 'месяце']],
  ['year', 'time', 31557600, ['jahr', 'jahre', 'jahren', 'рік', 'року', 'років', 'year', 'years', 'yr', 'yrs', 'год', 'года', 'лет', 'году', 'годов']],
  ['C', 'temp', 1, ['grad celsius', 'градусів цельсія', 'градусів c', '摄氏度', '℃', 'C', 'С', '°C', '°С', 'degrees c', 'degree c', 'degrees celsius', 'degree celsius', 'градусов цельсия', 'градуса цельсия', 'градус цельсия', 'градусов по цельсию', 'градуса по цельсию', 'градус по цельсию', 'градусов c', 'градуса c', 'градус c']],
  ['F', 'temp', 1, ['F', '°F', '°f', 'degrees f', 'degree f', 'degrees fahrenheit', 'degree fahrenheit', 'градусов фаренгейта', 'градуса фаренгейта', 'градус фаренгейта', 'градусов по фаренгейту', 'градуса по фаренгейту', 'градус по фаренгейту', 'градусов f', 'градуса f']],
  ['deg', 'temp', 1, ['grad', 'градусів', '°', 'degrees', 'degree', 'градус', 'градуса', 'градусов', 'градусам', 'градусах', 'градусами']],
  ['percent', 'conc', 1, ['%', 'percent', 'per cent', 'процент', 'процента', 'процентов', 'процентах']],
  ['ppm', 'conc', 1e-4, ['ppm']],
  ['mm', 'length', 1, ['mm', 'мм']],
  ['cm', 'length', 10, ['zentimeter', '厘米', 'cm', 'см']],
  ['m', 'length', 1000, ['m', 'м', 'meter', 'meters', 'metre', 'metres', 'метр', 'метра', 'метров']],
  ['km', 'length', 1e6, ['km', 'км', 'kilometer', 'kilometers', 'километр', 'километра', 'километров']],
  ['inch', 'length', 25.4, ['inch', 'inches', 'дюйм', 'дюйма', 'дюймов']],
  ['ft', 'length', 304.8, ['ft', 'feet', 'foot', 'фут', 'фута', 'футов']],
  ['yd', 'length', 914.4, ['yd', 'yds', 'yard', 'yards']],
  ['mile', 'length', 1609344, ['mile', 'miles', 'миля', 'мили', 'миль']],
  ['V', 'voltage', 1, ['V', 'В', 'volt', 'volts', 'вольт', 'вольта']],
  ['kV', 'voltage', 1e3, ['kV', 'кВ', 'kilovolt', 'kilovolts']],
  ['mV', 'voltage', 1e-3, ['mV', 'мВ']],
  ['A', 'current', 1, ['A', 'А', 'amp', 'amps', 'ampere', 'amperes', 'ампер', 'ампера']],
  ['mA', 'current', 1e-3, ['mA', 'мА']],
  ['W', 'power', 1, ['W', 'Вт', 'watt', 'watts', 'ватт', 'ватта']],
  ['kW', 'power', 1e3, ['kW', 'кВт', 'kilowatt', 'kilowatts']],
  ['Wh', 'energy', 1, ['Wh', 'Вт·ч', 'Вт⋅ч', 'watt-hour', 'watt-hours']],
  ['kWh', 'energy', 1e3, ['kWh', 'кВт·ч', 'кВт⋅ч']],
  ['Ah', 'charge', 1, ['Ah', 'А·ч', 'А⋅ч', 'ampere-hour', 'ampere-hours']],
];

const STRICT = new Set(['C', 'С', 'F', 'V', 'В', 'A', 'А', 'W']);

/** id -> {dim, factor}: factor converts to the base of the dim (g, ml, s, mm, V, A, W, Wh, Ah, percent). */
const UNITS = {};
const CI = new Map();
const CS = new Map();
for (const [id, dim, factor, forms] of DEFS) {
  UNITS[id] = { dim, factor };
  for (const f of forms) {
    if (STRICT.has(f)) CS.set(f, id);
    else CI.set(f.toLowerCase(), id);
  }
}
const CI_RE = new RegExp(`(?:${sortLong(CI.keys()).map(esc).join('|')})(?!(?!\\p{Script=Han})[\\p{L}\\p{N}])`, 'iuy');
const CS_RE = new RegExp(`(?:${sortLong(CS.keys()).map(esc).join('|')})(?!(?!\\p{Script=Han})[\\p{L}\\p{N}])`, 'uy');

// Number words: only when a unit follows.
const WORDS = new Map([
  ['half', 0.5], ['quarter', 0.25], ['половина', 0.5], ['половину', 0.5], ['половины', 0.5], ['половине', 0.5], ['половиной', 0.5],
  ['четверть', 0.25], ['четверти', 0.25], ['четвертью', 0.25], ['one', 1], ['two', 2], ['three', 3], ['four', 4], ['five', 5], ['six', 6], ['seven', 7], ['eight', 8],
  ['nine', 9], ['ten', 10], ['eleven', 11], ['twelve', 12], ['fifteen', 15], ['twenty', 20], ['thirty', 30], ['forty', 40], ['sixty', 60],
  ['один', 1], ['одна', 1], ['одну', 1], ['одной', 1], ['одно', 1], ['одного', 1], ['одному', 1], ['одним', 1], ['одном', 1],
  ['два', 2], ['две', 2], ['двух', 2], ['двум', 2], ['двумя', 2],
  ['три', 3], ['трёх', 3], ['трех', 3], ['трем', 3], ['трём', 3], ['тремя', 3],
  ['четыре', 4], ['четырёх', 4], ['четырех', 4], ['четырем', 4], ['четырём', 4], ['четырьмя', 4],
  ['пять', 5], ['пяти', 5], ['пятью', 5], ['шесть', 6], ['шести', 6], ['шестью', 6],
  ['семь', 7], ['семи', 7], ['семью', 7], ['восемь', 8], ['восьми', 8], ['восемью', 8],
  ['девять', 9], ['девяти', 9], ['девятью', 9], ['десять', 10], ['десяти', 10], ['десятью', 10],
  ['одиннадцать', 11], ['одиннадцати', 11], ['двенадцать', 12], ['двенадцати', 12],
  ['пятнадцать', 15], ['пятнадцати', 15], ['двадцать', 20], ['двадцати', 20], ['тридцать', 30], ['тридцати', 30],
  ['сорок', 40], ['сорока', 40], ['шестьдесят', 60], ['шестидесяти', 60], ['полтора', 1.5], ['полторы', 1.5],
]);
// Times words are units themselves: 'times' with value 1..3.
const TIMES = new Map([['once', 1], ['twice', 2], ['thrice', 3], ['однажды', 1], ['дважды', 2], ['трижды', 3]]);
// Numbers we do not read exactly: they only give 'unverified' when a unit follows (never silently dropped).
const UNPARSED = new Set([
  'hundred', 'hundreds', 'thousand', 'thousands', 'million', 'millions', 'dozen', 'dozens',
  'сто', 'двести', 'двухсот', 'триста', 'пятьсот', 'тысяча', 'тысячи', 'тысяч', 'тысячу', 'миллион', 'миллиона', 'миллионов',
  'дюжина', 'дюжину', 'дюжины', 'дюжин',
]);
const CJK_NUM = '[零〇一二三四五六七八九十百千万亿两]+';
const WORD_ALT = sortLong([...WORDS.keys(), ...UNPARSED]).map(esc).join('|');

const TOKEN_RE = new RegExp(
  `[-−]?\\d|[½¼¾]|${CJK_NUM}|(?<![\\p{L}\\p{N}])(?:(?:${sortLong([...WORDS.keys(), ...TIMES.keys(), ...UNPARSED]).map(esc).join('|')})(?![\\p{L}\\p{N}])|пол)`,
  'giu',
);
const CJK_NUM_RE = new RegExp(CJK_NUM, 'uy');
// Second number word after a unparsed/word number: "twenty-five", "twenty five", "двадцать пять", "one hundred".
const NUM_TAIL_RE = new RegExp(`[ \\u00A0-]+(?:${WORD_ALT})(?![\\p{L}\\p{N}])`, 'iuy');

/** Unit after a number we do not read exactly (optionally one more number word): {id, end} or null. */
function unparsedUnit(s, p) {
  const t = at(NUM_TAIL_RE, s, p);
  return unitAfter(s, t ? p + t[0].length : p);
}

/** Digits in any script (Arabic-Indic, Devanagari, fullwidth...) become ASCII of the same length; astral digits are left as is. */
function normDigits(t) {
  return t.replace(/\p{Nd}/gu, (c, off, str) => {
    if (c.length !== 1 || c.charCodeAt(0) < 0x80) return c;
    let start = off;
    while (start > 0 && str[start - 1].length === 1 && str.charCodeAt(start - 1) >= 0x80 && /\p{Nd}/u.test(str[start - 1])) start -= 1;
    return String((c.charCodeAt(0) - str.charCodeAt(start)) % 10);
  });
}
const CTX_EN = /(?<![\p{L}\p{N}])(?:for|about|least|after|within|wait)[ \u00A0]+an?[ \u00A0]+(hour|minute)s?(?![\p{L}\p{N}])/giu;
const CTX_RU1 = /(?<![\p{L}\p{N}])(?:кипят\p{L}*|вар\p{L}*|ждат\p{L}*|подожд\p{L}*|на|через)[ \u00A0]+(минуту|час)(?![\p{L}\p{N}])/giu;
const CTX_RU2 = /(?<![\p{L}\p{N}])в[ \u00A0]+течени[еи][ \u00A0]+(минуты|минуту|часа|час)(?![\p{L}\p{N}])/giu;

const R = {
  mixed: /(\d+)(?:[ \u00A0\u202F]+(\d+)\/(\d+)|[ \u00A0\u202F]*([½¼¾]))/uy,
  frac: /(\d+)\/(\d+)/uy,
  ufrac: /[½¼¾]/uy,
  thouC: /\d{1,3}(?:,\d{3})+(?!\d)/uy,
  thouS: /\d{1,3}(?:[ \u00A0\u202F]\d{3})+(?!\d)/uy,
  dec: /(\d+)[.,](\d+)/uy,
  int: /\d+/uy,
  half: /[ \u00A0\u202F]+с[ \u00A0\u202F]+половин\p{L}*/iuy,
  halfA: /[ \u00A0]+(?:a|an)(?![\p{L}\p{N}])/iuy,
  sep: /[ \u00A0\u202F]*(?:[–\-−]|(?<![\p{L}])(?:до|to)(?![\p{L}]))[ \u00A0\u202F]*/iuy,
  year: /[ \u00A0]*(?:гг?\.?|год(?:а|у|ом)?|годов|years?)(?![\p{L}\p{N}])/iuy,
  slash: /[ \u00A0]*\/[ \u00A0]*/uy,
  perEn: /[ \u00A0]+(?:to[ \u00A0]+)?(?:per|each|a|an)[ \u00A0]+/iuy,
  fill: /[ \u00A0]+(?:of|with|to)[ \u00A0]+\p{L}+/iuy,
  perNa: /[ \u00A0]+на[ \u00A0]+(?:1[ \u00A0]+)?/iuy,
  perV: /[ \u00A0]+в[ \u00A0]+/iuy,
  daily: /[ \u00A0]*(?:daily|ежедневно)(?![\p{L}\p{N}])/iuy,
};
const UF = { '½': 0.5, '¼': 0.25, '¾': 0.75 };

/** Match of [re] exactly at [p] (sticky regexes), or null. */
function at(re, s, p) {
  re.lastIndex = p;
  const m = re.exec(s);
  return m && m.index === p ? m : null;
}

/** Text with refs [n], list markers "1." at line start, and digits glued to letters (H2O, E-1) replaced by spaces; same length. */
function maskNonNumbers(t) {
  const sp = (m) => ' '.repeat(m.length);
  let s = t.replace(/\[\s*\d+(?:\s*[,–-]\s*\d+)*\s*\]/g, sp);
  s = s.replace(/^([ \t]*)\d{1,2}[.)](?=\s)/gm, (m, lead) => lead + sp(m.slice(lead.length)));
  // Only Latin letters glue (H2O, E-1): digits next to other scripts (服用500毫克, Дозa500) stay numbers.
  // A lone x/q right before a number (x3, q6h, q4-6h) is a multiplier or frequency, not a word: keep the number.
  s = s.replace(/([A-Za-z]-?)(\d+(?:[.,]\d+)?)/g, (m, pre, num, off) => {
    const letter = pre[0];
    const before = off > 0 ? t[off - 1] : '';
    if (/[xXqQ]/.test(letter) && !/[A-Za-z]/.test(before)) return m;
    return pre + sp(num);
  });
  return s;
}

/** Unit at exactly [p] (no spaces skipped): {id, end} or null. The longest form wins. */
function unitAt(s, p) {
  let best = null;
  CI_RE.lastIndex = p;
  let m = CI_RE.exec(s);
  if (m) best = { id: CI.get(m[0].toLowerCase()), end: p + m[0].length };
  CS_RE.lastIndex = p;
  m = CS_RE.exec(s);
  if (m && (!best || m[0].length > best.end - p)) best = { id: CS.get(m[0]), end: p + m[0].length };
  return best;
}

/** Unit after optional spaces at [p]. */
function unitAfter(s, p) {
  let q = p;
  while (q < s.length && (s[q] === ' ' || s[q] === '\u00A0' || s[q] === '\u202F')) q += 1;
  return unitAt(s, q);
}

/** A number at [p]: {value, end, ambiguous, plain} or null. Sign only after a space, start or bracket. */
function numberAt(s, p, cyr) {
  let q = p;
  let sign = 1;
  if ((s[q] === '-' || s[q] === '−') && /\d/.test(s[q + 1] || '')) {
    if (q === 0 || /[\s(\[,;:=]/.test(s[q - 1])) { sign = -1; q += 1; } else return null;
  }
  let value;
  let len = 0;
  let amb = false;
  let plain = false;
  let m;
  if ((m = at(R.mixed, s, q)) && (m[4] !== undefined || Number(m[3]) !== 0)) {
    value = m[4] !== undefined ? Number(m[1]) + UF[m[4]] : Number(m[1]) + Number(m[2]) / Number(m[3]);
    len = m[0].length;
  } else if ((m = at(R.frac, s, q)) && Number(m[2]) !== 0) {
    value = Number(m[1]) / Number(m[2]);
    len = m[0].length;
  } else if ((m = at(R.ufrac, s, q))) {
    value = UF[m[0]];
    len = 1;
  } else if ((m = at(R.thouC, s, q)) && m[0][0] !== '0') {
    value = Number(m[0].replace(/,/g, ''));
    len = m[0].length;
    amb = cyr;
  } else if ((m = at(R.thouS, s, q))) {
    value = Number(m[0].replace(/[ \u00A0\u202F]/g, ''));
    len = m[0].length;
  } else if ((m = at(R.dec, s, q))) {
    value = Number(`${m[1]}.${m[2]}`);
    len = m[0].length;
  } else if ((m = at(R.int, s, q))) {
    value = Number(m[0]);
    len = m[0].length;
    plain = true;
  } else return null;
  let end = q + len;
  if (Number.isInteger(value) && (m = at(R.half, s, end))) {
    value += 0.5;
    end += m[0].length;
  }
  return { value: sign * value, end, ambiguous: amb, plain };
}

/** Per-units after a quantity: "/kg", "per liter", "a day", "на литр" (or "на 1 литр"), "в день", "daily". */
function perParse(s, pos) {
  const per = [];
  let p = pos;
  for (;;) {
    const d = at(R.daily, s, p);
    if (d) {
      per.push({ unit: 'day', dim: UNITS.day.dim });
      p += d[0].length;
      continue;
    }
    let u = null;
    // "2 drops of bleach per gallon": one short "of/with/to <word>" phrase may stand before the per-marker.
    const fill = at(R.fill, s, p);
    for (const base of fill ? [p + fill[0].length, p] : [p]) {
      for (const re of [R.slash, R.perEn, R.perNa, R.perV]) {
        const m = at(re, s, base);
        if (m) {
          u = unitAt(s, base + m[0].length);
          if (u) break;
        }
      }
      if (u) break;
    }
    if (!u) break;
    per.push({ unit: u.id, dim: UNITS[u.id].dim });
    p = u.end;
  }
  return { per, end: p };
}

/** A quantity from [start] with unit [unit] that ends at [end]; per-units are read after it. */
function buildQty(original, s, start, values, unit, end, amb) {
  const { per, end: e2 } = perParse(s, end);
  return {
    end: e2,
    item: { start, q: { raw: original.slice(start, e2), values, unit, dim: UNITS[unit].dim, per, ambiguous: amb } },
  };
}

const YEAR_CTX = (w) => (w.toLowerCase() === 'hour' ? 'h' : 'min');
const RU_CTX = (w) => (w.startsWith('час') ? 'h' : 'min');

/**
 * parseQuantities(text) -> {quantities: [{raw, values, unit, dim, per, ambiguous}], bare: [{raw, value}]}.
 * values: [n] or [lo, hi]. unit: canonical id. per: [{unit, dim}]. Bare: digits that are not in a quantity.
 */
function parseQuantities(text) {
  const original = normDigits(String(text ?? ''));
  const cyr = /\p{Script=Cyrillic}/u.test(original);
  const s = maskNonNumbers(original);
  const items = [];
  const bare = [];
  const unparsed = [];

  for (const [re, unitOf] of [[CTX_EN, YEAR_CTX], [CTX_RU1, RU_CTX], [CTX_RU2, RU_CTX]]) {
    for (const m of s.matchAll(re)) {
      const { item } = buildQty(original, s, m.index, [1], unitOf(m[1]), m.index + m[0].length, false);
      items.push(item);
    }
  }

  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(s))) {
    const start = m.index;
    const tok = m[0];
    const low = tok.toLowerCase();
    if (/^[-−\d½¼¾]/.test(tok)) {
      const n1 = numberAt(s, start, cyr);
      if (!n1) { TOKEN_RE.lastIndex = start + 1; continue; }
      if (n1.plain && n1.value >= 1800 && n1.value <= 2100 && at(R.year, s, n1.end)) {
        TOKEN_RE.lastIndex = n1.end; // a year, not a quantity and not a bare number
        continue;
      }
      const u1 = unitAfter(s, n1.end);
      let ranged = false;
      const sep = at(R.sep, s, u1 ? u1.end : n1.end);
      if (sep) {
        const n2 = numberAt(s, sep.index + sep[0].length, cyr);
        if (n2) {
          const u2 = unitAfter(s, n2.end);
          const unit = u2 || u1;
          if (unit) {
            const r = buildQty(original, s, start, [n1.value, n2.value], unit.id, u2 ? u2.end : n2.end, n1.ambiguous || n2.ambiguous);
            items.push(r.item);
            TOKEN_RE.lastIndex = r.end;
            ranged = true;
          }
        }
      }
      if (ranged) continue;
      if (u1) {
        const r = buildQty(original, s, start, [n1.value], u1.id, u1.end, n1.ambiguous);
        items.push(r.item);
        TOKEN_RE.lastIndex = r.end;
      } else {
        // word: the first word right after the number (lower case), '' if none: a bare number is only confirmed by the same number and word.
        const after = /^[ \u00A0]*(\p{L}+)/u.exec(s.slice(n1.end));
        bare.push({ raw: original.slice(start, n1.end), value: n1.value, word: after ? after[1].toLowerCase() : '' });
        TOKEN_RE.lastIndex = n1.end;
      }
      continue;
    }
    if (low === 'пол') {
      let q = start + 3;
      while (s[q] === ' ' || s[q] === '-' || s[q] === '\u00A0') q += 1;
      const u = unitAt(s, q);
      if (!u) { TOKEN_RE.lastIndex = start + 3; continue; }
      const r = buildQty(original, s, start, [0.5], u.id, u.end, false);
      items.push(r.item);
      TOKEN_RE.lastIndex = r.end;
      continue;
    }
    if (TIMES.has(low)) {
      const r = buildQty(original, s, start, [TIMES.get(low)], 'times', start + tok.length, false);
      items.push(r.item);
      TOKEN_RE.lastIndex = r.end;
      continue;
    }
    let p = start + tok.length;
    if (low === 'half') {
      const a = at(R.halfA, s, p);
      if (a) p += a[0].length;
    }
    const exact = WORDS.has(low);
    const u = exact ? unitAfter(s, p) : null;
    if (u) {
      const r = buildQty(original, s, start, [WORDS.get(low)], u.id, u.end, false);
      items.push(r.item);
      TOKEN_RE.lastIndex = r.end;
      continue;
    }
    // Not read exactly (hundred, twenty-five, 五百, dozen): a unit after it is kept as unparsed.
    const v = unparsedUnit(s, p);
    if (v) {
      unparsed.push({ raw: original.slice(start, v.end), dim: UNITS[v.id].dim });
      TOKEN_RE.lastIndex = v.end;
      continue;
    }
    TOKEN_RE.lastIndex = start + tok.length;
  }

  items.sort((a, b) => a.start - b.start);
  return { quantities: items.map((x) => x.q), bare, unparsed };
}

module.exports = { parseQuantities, UNITS };
