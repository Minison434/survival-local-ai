const $ = (id) => document.getElementById(id);
const md = window.Markdown;
const I18n = window.I18n;

const EXAMPLE_KEYS = ['ex.1', 'ex.2', 'ex.3', 'ex.4', 'ex.5'];
const STAGE_KEYS = { query: 'stage.query', search: 'stage.search', answer: 'stage.answer', checking: 'stage.checking', fixing: 'stage.fixing' };
const MODELS_EVERY_MS = 20000;

let LANG = 'en';
let settingsSchema = null; // from settings:get
let readers = {}; // settings form: key -> function returning the value
let lastModels = null; // models:list result
let lastSys = null; // last sys:status
let lastLibrary = null; // library:list result
let sourcesView = { mode: 'empty' }; // empty | searching | hits
let chatTitleDefault = true;

const t = (key, vars) => I18n.t(LANG, key, vars);

/** Static texts (data-i18n, data-i18n-placeholder, data-i18n-title) and everything drawn from them. */
function applyLanguage(values) {
  LANG = I18n.resolveLang(values && values.language, navigator.language);
  document.documentElement.lang = LANG;
  document.title = 'SurvivalLocalAI';
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) node.placeholder = t(node.dataset.i18nPlaceholder);
  for (const node of document.querySelectorAll('[data-i18n-title]')) node.title = t(node.dataset.i18nTitle);
  if (chatTitleDefault) $('title').textContent = t('chat.new');
  renderExamples();
  renderStatus();
  renderSources();
  renderLibrary();
  renderMachine();
  if (settingsSchema && values) buildSettings(values);
}

function show(view) {
  for (const v of ['chat', 'library', 'settings']) {
    $(`view-${v}`).hidden = v !== view;
    $(`tab-${v}`).classList.toggle('active', v === view);
  }
  $('composer').hidden = view !== 'chat';
  if (view === 'library') loadLibrary();
  if (view === 'settings') loadSettings();
}
$('tab-chat').onclick = () => show('chat');
$('tab-library').onclick = () => show('library');
$('tab-settings').onclick = () => show('settings');

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

// ---------- model server line (left column) ----------
function renderStatus() {
  const box = $('status');
  box.replaceChildren();
  const r = lastModels;
  if (!r) { box.textContent = t('status.checking'); return; }
  if (!r.ok) {
    box.appendChild(el('div', 'warning', t('status.noServer')));
    box.appendChild(el('div', '', t('status.error', { error: r.error })));
    return;
  }
  box.appendChild(el('div', '', r.backend === 'ollama' ? t('status.ollama', { model: r.model }) : t('status.server', { model: r.model })));
  if (r.visionModel && r.visionModel !== r.model) box.appendChild(el('div', '', t('status.vision', { model: r.visionModel })));
}

async function refreshModels() {
  try {
    lastModels = await window.sla.listModels();
  } catch (e) {
    lastModels = { ok: false, error: String((e && e.message) || e) };
  }
  renderStatus();
}

// ---------- chat ----------
let photo = null; // {base64, url, name}
let current = null; // {bot, warns, body, tail, stage, pending, text, sources, photoUrl, warned}

function attach(file) {
  if (!file || !file.type.startsWith('image/')) return;
  const reader = new FileReader();
  reader.onload = () => {
    const url = String(reader.result);
    photo = { base64: url.slice(url.indexOf(',') + 1), url, name: file.name || t('chat.photoName') };
    $('thumb').src = url;
    $('attname').textContent = photo.name;
    $('attached').hidden = false;
  };
  reader.readAsDataURL(file);
}
$('attach').onclick = () => $('file').click();
$('file').onchange = () => { attach($('file').files[0]); $('file').value = ''; };
$('detach').onclick = () => { photo = null; $('attached').hidden = true; };
document.addEventListener('paste', (e) => { const f = [...(e.clipboardData?.files || [])].find((x) => x.type.startsWith('image/')); if (f) attach(f); });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { e.preventDefault(); attach(e.dataTransfer?.files?.[0]); });

function addMsg(kind, text) {
  $('empty').hidden = true;
  const d = el('div', `msg ${kind}`);
  if (text !== undefined) d.textContent = text;
  $('log').appendChild(d);
  d.scrollIntoView({ block: 'end' });
  return d;
}

/** The answer bubble: warnings on top, the answer text, then the status line and notes. */
function startAnswer(photoUrl) {
  const bot = addMsg('bot');
  const warns = el('div', 'warns');
  const body = el('div', 'answer');
  const tail = el('div', 'tail');
  const stage = el('div', 'working', t('stage.query'));
  const pending = el('div', 'note', t('chat.notChecked'));
  pending.hidden = true;
  tail.append(stage, pending);
  bot.append(warns, body, tail);
  return { bot, warns, body, tail, stage, pending, text: '', sources: [], photoUrl, warned: false };
}

function setBusy(busy) {
  $('send').disabled = busy;
  $('cancel').hidden = !busy;
}

function renderSources() {
  const box = $('sources');
  box.replaceChildren();
  if (sourcesView.mode === 'empty') { box.appendChild(el('span', 'muted', t('src.empty'))); return; }
  if (sourcesView.mode === 'searching') { box.appendChild(el('span', 'muted', t('src.searching'))); return; }
  const { hits, cited = [] } = sourcesView;
  if (!hits.length) { box.appendChild(el('span', 'muted', t('src.none'))); return; }
  hits.forEach((h, i) => {
    const b = el('button', `src${cited.includes(i + 1) ? ' cited' : ''}`);
    b.dataset.n = String(i + 1);
    const head = el('span');
    head.append(el('span', 'n', `[${i + 1}]`), document.createTextNode(h.title || t('src.untitled')));
    b.appendChild(head);
    b.appendChild(el('span', 'a', [h.archiveTitle, h.heading, h.page ? t('src.page', { n: h.page }) : ''].filter(Boolean).join(' › ')));
    b.appendChild(el('span', 's', h.snippet));
    b.onclick = () => openArticle(h.archive, h.url, h.ns || 'C', h);
    box.appendChild(b);
  });
}

async function renderCompare(hits, photoUrl) {
  const card = $('comparecard');
  const box = $('compare');
  if (!photoUrl) { card.hidden = true; return; }
  card.hidden = false;
  box.replaceChildren();
  box.appendChild(el('div', 'lbl', t('cmp.label')));
  const mine = el('img', 'mine');
  mine.src = photoUrl;
  mine.alt = t('chat.photoAlt');
  mine.onclick = () => zoom(photoUrl);
  box.appendChild(mine);
  for (const h of hits.filter((x) => x.kind === 'html').slice(0, 3)) {
    for (const src of await window.sla.pictures(h.archive, h.url)) {
      const img = el('img');
      img.src = src;
      img.alt = h.title;
      img.title = h.title;
      img.onclick = () => zoom(src);
      box.appendChild(img);
    }
  }
}

function zoom(src) {
  $('vtitle').textContent = t('viewer.picture');
  $('vwhere').textContent = '';
  const img = el('img');
  img.src = src;
  $('vbody').replaceChildren(img);
  $('viewer').hidden = false;
}

/** The text for an error: the model server message is the same plain text as in the left column. */
function errorText(message) {
  const s = String(message || '');
  if (s.startsWith('No model server is running')) return t('status.noServer');
  if (s === 'Cancelled') return t('err.cancelled');
  return s;
}

window.sla.onAsk((e) => {
  if (e.type === 'model') refreshModels();
  if (!current) return;
  if (e.type === 'photo') {
    const kw = e.keywords ? t('chat.keywords', { kw: e.keywords }) : '';
    addMsg('seen', t('chat.seen', { text: `${e.description.replace(/\s+/g, ' ').slice(0, 400)}${kw}` }));
  }
  if (e.type === 'status' && STAGE_KEYS[e.stage]) current.stage.textContent = t(STAGE_KEYS[e.stage]);
  if (e.type === 'warning' && e.text) {
    current.warned = true;
    current.warns.appendChild(el('div', 'warning', e.text));
    current.bot.scrollIntoView({ block: 'end' });
  }
  if (e.type === 'sources') {
    current.sources = e.hits;
    sourcesView = { mode: 'hits', hits: e.hits, cited: [] };
    renderSources();
    renderCompare(e.hits, current.photoUrl);
    if (!e.hits.length) current.tail.insertBefore(el('div', 'note', t('chat.noHits')), current.stage);
  }
  if (e.type === 'token' && e.content) {
    current.text += e.content;
    current.body.innerHTML = md.renderAnswer(current.text, current.sources.length);
    current.pending.hidden = false;
    current.bot.scrollIntoView({ block: 'end' });
  }
  if (e.type === 'done') {
    current.body.innerHTML = md.renderAnswer(e.content, current.sources.length);
    current.tail.replaceChildren();
    if (e.warning && !current.warned) current.warns.appendChild(el('div', 'warning', e.warning));
    if (e.noLibrary) current.tail.appendChild(el('div', 'note', t('chat.noLibrary')));
    if (e.check) {
      const box = el('div', 'check');
      box.appendChild(el('div', 'check-title', e.check.title));
      for (const line of e.check.lines) box.appendChild(el('div', 'check-line', line));
      current.tail.appendChild(box);
    }
    for (const note of e.notes || []) current.tail.appendChild(el('div', 'note', note));
    if (/\d/.test(String(e.content || ''))) current.tail.appendChild(el('div', 'note', t('chat.codeScope')));
    sourcesView = { mode: 'hits', hits: current.sources, cited: e.cited || [] };
    renderSources();
    current = null;
    setBusy(false);
  }
  if (e.type === 'error') {
    const msg = errorText(e.message);
    if (current.warned) {
      current.body.replaceChildren();
      current.tail.replaceChildren();
      current.tail.appendChild(el('div', 'err', msg));
    } else {
      current.bot.remove();
      addMsg('err', msg);
    }
    current = null;
    setBusy(false);
  }
});

$('log').addEventListener('click', (ev) => {
  const b = ev.target.closest('.cite');
  if (!b) return;
  const src = document.querySelector(`.src[data-n="${b.dataset.n}"]`);
  if (!src) return;
  for (const s of document.querySelectorAll('.src.hot')) s.classList.remove('hot');
  src.classList.add('hot');
  src.scrollIntoView({ block: 'nearest' });
});

$('chatform').onsubmit = (ev) => {
  ev.preventDefault();
  const q = $('input').value.trim();
  if (!q && !photo) return;
  const user = addMsg('user');
  if (photo) { const im = el('img'); im.src = photo.url; user.appendChild(im); }
  user.appendChild(document.createTextNode(q || t('chat.photoOnly')));
  if (chatTitleDefault) {
    chatTitleDefault = false;
    $('title').textContent = (q || t('chat.photo')).slice(0, 60);
  }
  current = startAnswer(photo ? photo.url : '');
  window.sla.ask(q, photo ? photo.base64 : null);
  $('input').value = '';
  photo = null;
  $('attached').hidden = true;
  sourcesView = { mode: 'searching' };
  renderSources();
  setBusy(true);
};
$('input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('chatform').requestSubmit(); } });
$('cancel').onclick = () => window.sla.cancel();
$('newchat').onclick = async () => {
  await window.sla.resetChat();
  $('log').replaceChildren();
  $('empty').hidden = false;
  chatTitleDefault = true;
  $('title').textContent = t('chat.new');
  sourcesView = { mode: 'empty' };
  renderSources();
  $('comparecard').hidden = true;
  show('chat');
};

function renderExamples() {
  const ex = $('examples');
  ex.replaceChildren();
  for (const key of EXAMPLE_KEYS) {
    const b = el('button', '', t(key));
    b.type = 'button';
    b.onclick = () => { $('input').value = t(key); $('input').focus(); };
    ex.appendChild(b);
  }
}

// ---------- article viewer ----------
async function openArticle(archive, url, ns, hit) {
  $('vtitle').textContent = (hit && hit.title) || url;
  $('vwhere').textContent = hit ? [hit.archiveTitle, hit.page ? t('src.page', { n: hit.page }) : ''].filter(Boolean).join(' › ') : '';
  $('vbody').replaceChildren(el('span', 'muted', t('viewer.opening')));
  $('viewer').hidden = false;
  const a = await window.sla.article(archive, url, ns);
  const body = $('vbody');
  body.replaceChildren();
  if (!a || a.error) { body.appendChild(el('p', 'muted', a && a.error ? a.error : t('viewer.notFound'))); return; }
  $('vtitle').textContent = a.title;
  if (a.kind === 'pdf') {
    const note = el('div', 'pdfnote');
    note.appendChild(el('div', '', t('pdf.note')));
    if (hit) note.appendChild(el('div', 'muted', hit.page ? t('pdf.foundPage', { page: hit.page, snip: hit.snippet }) : t('pdf.found', { snip: hit.snippet })));
    const open = el('button', '', t('pdf.open'));
    open.onclick = async () => { const r = await window.sla.openPdf(archive, url); if (!r.ok) open.textContent = t('pdf.fail', { error: r.error }); };
    note.appendChild(open);
    body.appendChild(note);
    return;
  }
  const holder = document.createElement('div');
  holder.innerHTML = a.html; // already cleaned by the main process (allow-list)
  body.appendChild(holder);
  body.scrollTop = 0;
}
$('vbody').addEventListener('click', (ev) => {
  const a = ev.target.closest('a[data-kb]');
  if (!a) return;
  ev.preventDefault();
  try { const tt = JSON.parse(a.dataset.kb); openArticle(tt.a, tt.u, tt.n, null); } catch { /* ignore a broken link */ }
});
$('vclose').onclick = () => { $('viewer').hidden = true; };
$('viewer').addEventListener('click', (e) => { if (e.target === $('viewer')) $('viewer').hidden = true; });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('viewer').hidden = true; });

// ---------- library ----------
function fmtSize(mb) { return mb >= 1024 ? t('size.gb', { n: (mb / 1024).toFixed(1) }) : t('size.mb', { n: mb }); }

async function loadLibrary() {
  lastLibrary = await window.sla.listLibrary();
  renderLibrary();
}

function renderLibrary() {
  const list = lastLibrary;
  if (!list) return;
  const table = $('archives');
  table.replaceChildren();
  const head = el('tr');
  for (const h of [t('lib.col.archive'), t('lib.col.size'), t('lib.col.index'), '']) head.appendChild(el('th', '', h));
  table.appendChild(head);
  for (const a of list) {
    const tr = el('tr');
    tr.appendChild(el('td', '', a.title));
    tr.appendChild(el('td', '', fmtSize(a.sizeMb)));
    const st = el('td', a.indexed ? 'tagok' : a.partial ? 'tagpart' : 'muted', a.indexed ? t('lib.ready', { n: a.chunks }) : a.partial ? t('lib.partial', { n: a.chunks }) : t('lib.noIndex'));
    tr.appendChild(st);
    const act = el('td');
    if (!a.indexed) {
      const b = el('button', '', a.partial ? t('lib.continue') : t('lib.index'));
      b.onclick = async () => { const r = await window.sla.startIndex(a.archive); if (!r.ok) alert(r.error); else { $('indexlog').hidden = false; $('indexlog').textContent = ''; } };
      act.appendChild(b);
    }
    tr.appendChild(act);
    table.appendChild(tr);
  }
  const done = list.filter((x) => x.indexed).length;
  const lib = $('libcard');
  lib.replaceChildren();
  kv(lib, t('lib.kvCount'), String(list.length));
  kv(lib, t('lib.kvIndexed'), t('lib.ofTotal', { done, total: list.length }));
  kv(lib, t('lib.kvSize'), fmtSize(list.reduce((s, x) => s + x.sizeMb, 0)));
}

window.sla.onIndex((e) => {
  const log = $('indexlog');
  if (e.line) { log.hidden = false; log.textContent = `${log.textContent}${e.archive}: ${e.line}\n`.slice(-6000); log.scrollTop = log.scrollHeight; }
  if (e.finished) { log.textContent += e.code === 0 ? `${t('index.done')}\n` : `${t('index.stopped', { code: e.code })}\n`; loadLibrary(); }
});

// ---------- settings ----------
async function loadSettings() {
  const { schema, values } = await window.sla.getSettings();
  settingsSchema = schema;
  buildSettings(values);
}

function buildSettings(values) {
  const box = $('settings');
  box.replaceChildren();
  readers = {};
  for (const s of settingsSchema) {
    const row = el('div', 'row');
    const text = el('div');
    text.append(el('div', 't', t(`set.${s.key}.title`)), el('div', 'd', t(`set.${s.key}.desc`)));
    let input;
    if (s.type === 'boolean') { input = el('input'); input.type = 'checkbox'; input.checked = values[s.key]; readers[s.key] = () => input.checked; }
    else if (s.type === 'number') { input = el('input'); input.type = 'number'; input.min = s.min; input.max = s.max; input.value = values[s.key]; readers[s.key] = () => Number(input.value); }
    else if (s.type === 'choice') {
      input = el('select');
      for (const o of s.options) { const opt = el('option', '', t(`set.${s.key}.opt.${o}`)); opt.value = o; input.appendChild(opt); }
      input.value = values[s.key];
      readers[s.key] = () => input.value;
    }
    else { input = el('input'); input.type = 'text'; input.value = values[s.key]; readers[s.key] = () => input.value.trim(); }
    row.append(text, input);
    box.appendChild(row);
  }
  $('save').onclick = async () => {
    const v = {};
    for (const k of Object.keys(readers)) v[k] = readers[k]();
    const saved = await window.sla.saveSettings(v);
    applyLanguage(saved);
    $('saved').textContent = t('settings.saved');
    setTimeout(() => { $('saved').textContent = ''; }, 2000);
    refreshModels();
  };
}

// ---------- machine ----------
function kv(parent, k, v) {
  const row = el('div', 'kv');
  row.append(el('span', '', k), el('span', '', v));
  parent.appendChild(row);
}
function bar(pct) {
  const b = el('div', pct > 90 ? 'bar hot' : 'bar');
  const f = el('span');
  f.style.width = `${Math.min(100, Math.max(0, pct))}%`;
  b.appendChild(f);
  return b;
}

function renderMachine() {
  const s = lastSys;
  if (!s) return;
  const box = $('machine');
  box.replaceChildren();
  if (s.gpu) {
    kv(box, t('machine.card'), s.gpu.name);
    box.appendChild(bar((s.gpu.usedMb / s.gpu.totalMb) * 100));
    kv(box, t('machine.vram'), t('size.gb', { n: `${(s.gpu.usedMb / 1024).toFixed(1)} / ${(s.gpu.totalMb / 1024).toFixed(1)}` }));
  } else kv(box, t('machine.card'), t('machine.noData'));
  if (!s.loaded.length) kv(box, t('machine.loaded'), t('machine.nothing'));
  for (const m of s.loaded) kv(box, t('machine.loaded'), `${m.name} · ${t('size.gb', { n: m.vramGb })}`);
  if (s.indexing) kv(box, t('machine.indexing'), t('machine.running'));
}
window.sla.onSys((s) => { lastSys = s; renderMachine(); });

// ---------- start ----------
show('chat');
(async () => {
  let values = null;
  try {
    const r = await window.sla.getSettings();
    settingsSchema = r.schema;
    values = r.values;
  } catch { /* the window still works with the defaults */ }
  applyLanguage(values || {});
  refreshModels();
  loadLibrary();
  setInterval(refreshModels, MODELS_EVERY_MS);
})();
