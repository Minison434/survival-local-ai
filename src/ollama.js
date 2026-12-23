// The only network this app uses: the local Ollama server on this computer.
const BASE = process.env.OLLAMA_URL || 'http://127.0.0.1:11434';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/** Throws unless the Ollama address is on this computer. */
function assertLocal(base = BASE) {
  const u = new URL(base);
  if (!LOOPBACK.has(u.hostname)) throw new Error(`blocked: ${u.hostname} is not a local address`);
}

/** A signal that fires when [signal] fires or after [ms]. */
function withTimeout(signal, ms) {
  const parts = [AbortSignal.timeout(ms)];
  if (signal) parts.push(signal);
  return AbortSignal.any(parts);
}

/** Installed models: [{name, sizeGb, capabilities}], or throws. */
async function listModels({ base = BASE, fetchFn = fetch, signal } = {}) {
  assertLocal(base);
  const res = await fetchFn(`${base}/api/tags`, { redirect: 'error', signal: withTimeout(signal, 8000) });
  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return (data.models || []).map((m) => ({ name: m.name, sizeGb: Math.round((m.size / 1e9) * 10) / 10, capabilities: m.capabilities || [] }));
}

/** Embeddings for [texts]; on the processor by default, so the graphics card stays free for the answer model. */
async function embed(texts, { base = BASE, model = 'bge-m3', gpu = false, fetchFn = fetch, signal, timeoutMs = 120000 } = {}) {
  assertLocal(base);
  const res = await fetchFn(`${base}/api/embed`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts, truncate: true, ...(gpu ? {} : { options: { num_gpu: 0 } }), keep_alive: '10m' }),
    redirect: 'error',
    signal: withTimeout(signal, timeoutMs),
  });
  if (!res.ok) throw new Error(`embedding HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  if (!Array.isArray(data.embeddings) || data.embeddings.length !== texts.length) throw new Error('embedding answer has the wrong shape');
  return data.embeddings;
}

/** One streamed chat; calls onToken({content, thinking}); returns {content, thinking, finish}. */
async function chat({ base = BASE, model, messages, options, think = false, keepAlive = '10m', signal }, { fetchFn = fetch, onToken } = {}) {
  assertLocal(base);
  const res = await fetchFn(`${base}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages, stream: true, think, keep_alive: keepAlive, ...(options ? { options } : {}) }),
    redirect: 'error',
    signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  let content = '';
  let thinking = '';
  let finish = null;
  const handle = (line) => {
    if (!line.trim()) return;
    const obj = JSON.parse(line);
    if (obj.error) throw new Error(obj.error);
    const piece = { content: obj.message?.content || '', thinking: obj.message?.thinking || '' };
    content += piece.content;
    thinking += piece.thinking;
    if (obj.done_reason) finish = obj.done_reason;
    if (piece.content || piece.thinking) onToken?.(piece);
  };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      handle(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
    }
  }
  handle(buffer);
  return { content, thinking, finish };
}

module.exports = { assertLocal, listModels, embed, chat };
