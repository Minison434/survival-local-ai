// Client for a server with the OpenAI protocol on this computer: llama-server or Strata. Base looks like http://127.0.0.1:8080/v1.
const { assertLocal } = require('./ollama');

/** A signal that fires when [signal] fires or after [ms]. */
function withTimeout(signal, ms) {
  const parts = [AbortSignal.timeout(ms)];
  if (signal) parts.push(signal);
  return AbortSignal.any(parts);
}

/** Models the server lists: [{name, sizeGb, capabilities}], or throws. */
async function listModels({ base, fetchFn = fetch, signal, timeoutMs = 3000 } = {}) {
  assertLocal(base);
  const res = await fetchFn(`${base}/models`, { redirect: 'error', signal: withTimeout(signal, timeoutMs) });
  if (!res.ok) throw new Error(`model server HTTP ${res.status}`);
  const data = await res.json();
  return (Array.isArray(data.data) ? data.data : [])
    .filter((m) => typeof m?.id === 'string' && m.id)
    .map((m) => ({ name: m.id, sizeGb: 0, capabilities: [] }));
}

/** Messages in the OpenAI form: a picture becomes an image_url part. */
function wireMessages(messages) {
  return messages.map((m) => {
    const { images, ...rest } = m;
    if (!Array.isArray(images) || !images.length) return rest;
    return {
      ...rest,
      content: [
        { type: 'text', text: m.content || '' },
        ...images.map((b64) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64}` } })),
      ],
    };
  });
}

/** One streamed chat; calls onToken({content, thinking}); returns {content, thinking, finish}. */
async function chat({ base, model, messages, options, think = false, signal }, { fetchFn = fetch, onToken } = {}) {
  assertLocal(base);
  const body = {
    model,
    messages: wireMessages(messages),
    stream: true,
    temperature: options?.temperature,
    chat_template_kwargs: { enable_thinking: Boolean(think) },
  };
  if (options?.num_predict) body.max_tokens = options.num_predict;
  const res = await fetchFn(`${base}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    redirect: 'error',
    signal,
  });
  if (!res.ok) throw new Error(`model server HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);

  let content = '';
  let thinking = '';
  let finish = null;
  let sawDone = false;
  const handle = (raw) => {
    const line = raw.trim();
    if (!line.startsWith('data:')) return; // empty lines, comments, other SSE fields
    const data = line.slice(5).trim();
    if (!data) return;
    if (data === '[DONE]') { sawDone = true; return; }
    const obj = JSON.parse(data);
    if (obj.error) throw new Error(String(obj.error.message || obj.error));
    const choice = obj.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    const d = choice?.delta || {};
    const piece = { content: d.content || '', thinking: d.reasoning_content || d.reasoning || '' };
    content += piece.content;
    thinking += piece.thinking;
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
  buffer += decoder.decode();
  if (buffer) handle(buffer);
  if (!sawDone && !finish) throw new Error('the model server closed the stream before the answer was complete');
  return { content, thinking, finish };
}

/** Embeddings for [texts] in the order of the input; throws on a wrong answer. */
async function embed(texts, { base, model, fetchFn = fetch, signal, timeoutMs = 120000 } = {}) {
  assertLocal(base);
  const res = await fetchFn(`${base}/embeddings`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: texts }),
    redirect: 'error',
    signal: withTimeout(signal, timeoutMs),
  });
  if (!res.ok) throw new Error(`embedding HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const items = Array.isArray(data?.data) ? data.data : null;
  if (!items || items.length !== texts.length) throw new Error('embedding answer has the wrong shape');
  const out = new Array(texts.length);
  for (const it of items) {
    if (!Number.isInteger(it?.index) || it.index < 0 || it.index >= texts.length || !Array.isArray(it.embedding) || out[it.index]) {
      throw new Error('embedding answer has the wrong shape');
    }
    out[it.index] = it.embedding;
  }
  return out;
}

module.exports = { listModels, chat, embed };
