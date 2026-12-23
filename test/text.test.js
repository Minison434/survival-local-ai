const test = require('node:test');
const assert = require('node:assert');
const { decodeEntities, htmlTitle, htmlToText, chunkText } = require('../src/text');

test('entities: named, numeric, unknown stay as they are', () => {
  assert.strictEqual(decodeEntities('a &amp; b &lt;c&gt; &#176;C &#x2103; &unknown; &nbsp;x'), 'a & b <c> °C ℃ &unknown;  x');
});

test('title from <title> or <h1>', () => {
  assert.strictEqual(htmlTitle('<html><head><title> Solar &amp; wind </title></head></html>'), 'Solar & wind');
  assert.strictEqual(htmlTitle('<h1>Water <b>filter</b></h1>'), 'Water filter');
  assert.strictEqual(htmlTitle('<p>nothing</p>'), '');
});

test('htmlToText drops scripts and menus, keeps structure', () => {
  const html = '<head><title>t</title><style>a{}</style></head><nav>Menu</nav><script>alert(1)</script>' +
    '<h2>Boiling</h2><p>Boil water for <b>one</b> minute.</p><ul><li>Cool it</li><li>Store it</li></ul>' +
    '<table><tr><td>A</td><td>B</td></tr></table><!-- c --><svg><text>no</text></svg>';
  const t = htmlToText(html);
  assert.ok(!/alert|Menu|a\{\}|no\b/.test(t.replace('nothing', '')), t);
  assert.match(t, /## Boiling/);
  assert.match(t, /Boil water for one minute\./);
  assert.match(t, /- Cool it\n- Store it/);
  assert.match(t, /A \| B/);
});

test('chunkText: sizes, headings, overlap', () => {
  const para = (n) => `Sentence number ${n} about purifying water with sunlight and bottles. `.repeat(6).trim();
  const text = `# Water\n\n${para(1)}\n\n${para(2)}\n\n## Fire\n\n${para(3)}\n\n${para(4)}`;
  const chunks = chunkText(text, { size: 600, overlap: 80 });
  assert.ok(chunks.length >= 4);
  for (const c of chunks) assert.ok(c.text.length <= 900, `chunk too long: ${c.text.length}`);
  assert.strictEqual(chunks[0].heading, 'Water');
  assert.ok(chunks.some((c) => c.heading === 'Fire'));
  assert.ok(chunks.every((c) => c.text.length >= 40));
});

test('chunkText: short text is one chunk, tiny text is dropped, a huge unbroken line is cut', () => {
  assert.strictEqual(chunkText('Boil water for ten minutes at high altitude to be safe.').length, 1);
  assert.strictEqual(chunkText('hi').length, 0);
  const long = chunkText('x'.repeat(5000), { size: 1000, overlap: 100 });
  assert.ok(long.length >= 4);
  assert.ok(long.every((c) => c.text.length <= 1500));
});
