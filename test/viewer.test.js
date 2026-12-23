const test = require('node:test');
const assert = require('node:assert');
const { sanitizeArticle, pictureSources } = require('../src/viewer');

const opts = {
  resolveImage: (src) => (/^(\.\/|\/)?[\w\-./%]+\.(webp|jpg|png)$/i.test(src) ? `kb://x/${src.replace(/^\.?\//, '')}` : null),
  resolveLink: (href) => (/^[\w\-./%]+$/.test(href) ? href : null),
};

test('scripts, handlers, frames, forms and styles never get through', () => {
  const evil = '<p onclick="steal()">Hi</p><script>alert(1)</script><img src="x.png" onerror="alert(2)"><iframe src="http://evil"></iframe>' +
    '<a href="javascript:alert(3)">click</a><style>body{display:none}</style><form action="http://evil"><input></form><svg onload="alert(4)"></svg>' +
    '<object data="x"></object><div style="position:fixed">d</div><embed src="e">';
  const out = sanitizeArticle(evil, opts);
  assert.ok(!/script|onclick|onerror|onload|iframe|javascript:|<style|<form|<input|<svg|<object|<embed|style=/i.test(out), out);
  assert.match(out, /<p>Hi<\/p>/);
  assert.match(out, /<img src="kb:\/\/x\/x.png" alt="" loading="lazy">/);
  assert.match(out, /<a>click<\/a>/);
});

test('pictures from outside the archive are dropped, internal ones rewritten', () => {
  const out = sanitizeArticle('<img src="http://evil/x.png"><img src="./a/b.webp" alt="A &amp; B"><img src="data:image/png;base64,AAA">', opts);
  assert.ok(!/evil|data:/.test(out));
  assert.match(out, /<img src="kb:\/\/x\/a\/b.webp" alt="A &amp; B" loading="lazy">/);
});

test('internal links become viewer links, others plain text', () => {
  const out = sanitizeArticle('<a href="Water_filter" title="t" onclick="x()">filter</a> <a href="https://x.org/">web</a>', opts);
  assert.match(out, /<a href="#" data-kb="Water_filter">filter<\/a>/);
  assert.ok(!/x\.org|onclick/.test(out));
  assert.match(out, /<a>web<\/a>/);
});

test('structure is kept and unclosed tags are closed; attributes are limited', () => {
  const out = sanitizeArticle('<body><h2 id="x" class="y">Title</h2><ul><li>one<li>two</ul><table><tr><td colspan="2" style="x">c</td><td colspan="evil">d</table></body>', opts);
  assert.match(out, /<h2>Title<\/h2>/);
  assert.match(out, /<ul><li>one<li>two<\/li><\/li><\/ul>|<ul><li>one/);
  assert.match(out, /<td colspan="2">c<\/td>/);
  assert.ok(!/evil|style|class|id=/.test(out));
  assert.ok(out.endsWith('</table>'));
});

test('stray angle brackets in text are escaped', () => {
  const out = sanitizeArticle('<p>1 < 2 and 3 > 2</p>', opts);
  assert.ok(!/< 2/.test(out.replace('&lt; 2', '')), out);
});

test('pictureSources skips icons, svg and gif and limits the number', () => {
  const html = '<img src="logo.png"><img src="a.webp"><img src="b.svg"><img src="c.gif"><img src="a.webp"><img src="d.jpg"><img src="e.jpg"><img src="f.jpg"><img src="g.jpg">';
  assert.deepStrictEqual(pictureSources(html, 3), ['a.webp', 'd.jpg', 'e.jpg']);
});
