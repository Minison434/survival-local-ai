const test = require('node:test');
const assert = require('node:assert');
const { renderAnswer } = require('../src/renderer/markdown');

test('html in the answer is escaped, never executed', () => {
  const out = renderAnswer('<img src=x onerror=alert(1)> <script>alert(2)</script> **ok**');
  assert.ok(!/<img|<script|onerror=alert\(1\)>/.test(out.replace(/&lt;[^]*?&gt;/g, '')), out);
  assert.match(out, /&lt;script&gt;/);
  assert.match(out, /<strong>ok<\/strong>/);
});

test('lists, numbered steps, headings, paragraphs', () => {
  const out = renderAnswer('## Water\nFirst line\n\n- boil\n- cool\n\n1. one\n2) two');
  assert.match(out, /<h4>Water<\/h4>/);
  assert.match(out, /<ul><li>boil<\/li><li>cool<\/li><\/ul>/);
  assert.match(out, /<ol><li>one<\/li><li>two<\/li><\/ol>/);
  assert.match(out, /<p>First line<\/p>/);
});

test('citations become buttons only when the source exists', () => {
  const out = renderAnswer('Boil it [1][2]. Not real [7].', 2);
  assert.match(out, /<button type="button" class="cite" data-n="1">1<\/button><button type="button" class="cite" data-n="2">2<\/button>/);
  assert.ok(out.includes('[7]'));
  assert.ok(!renderAnswer('x [1]', 0).includes('<button'));
});

test('inline code and italic', () => {
  assert.match(renderAnswer('use `fire` and *dry* wood'), /<code>fire<\/code> and <em>dry<\/em> wood/);
});
