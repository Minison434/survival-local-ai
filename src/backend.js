// Picks the model server for each request: the OpenAI-protocol server (llama-server, Strata) or Ollama. Nothing is cached between requests.
const ollama = require('./ollama');
const openai = require('./openai');

const DEFAULT_OLLAMA = 'http://127.0.0.1:11434';
const PREFERRED_OLLAMA_CHAT = 'gemma4:12b';

const cancelled = () => new Error('Cancelled');

function createBackend({ getSettings, fetchFn = fetch, ollamaUrl = process.env.OLLAMA_URL || DEFAULT_OLLAMA }) {
  const throwIfCancelled = (signal) => { if (signal?.aborted) throw cancelled(); };

  /** Asks one server for its model list; [] + ok:false when it does not answer. */
  async function probeOpenAi(s, signal) {
    try {
      return { ok: true, models: await openai.listModels({ base: s.serverUrl, fetchFn, signal }) };
    } catch (e) {
      throwIfCancelled(signal);
      return { ok: false, error: e };
    }
  }

  async function probeOllama(signal) {
    try {
      return { ok: true, models: await ollama.listModels({ base: ollamaUrl, fetchFn, signal }) };
    } catch (e) {
      throwIfCancelled(signal);
      return { ok: false, error: e };
    }
  }

  /** The server that answers now and its model names: {backend, base, models}. */
  async function pickServer(signal) {
    throwIfCancelled(signal);
    const s = getSettings();
    const choice = s.backend || 'auto';
    if (choice === 'openai') {
      const r = await probeOpenAi(s, signal);
      if (!r.ok) throw new Error(`No model server is running. Start llama-server (or Strata) at ${s.serverUrl}.`);
      return { backend: 'openai', base: s.serverUrl, models: r.models };
    }
    if (choice === 'ollama') {
      const r = await probeOllama(signal);
      if (!r.ok) throw new Error(`No model server is running. Start Ollama at ${ollamaUrl}.`);
      return { backend: 'ollama', base: ollamaUrl, models: r.models };
    }
    const first = await probeOpenAi(s, signal);
    if (first.ok) return { backend: 'openai', base: s.serverUrl, models: first.models };
    const second = await probeOllama(signal);
    if (second.ok) return { backend: 'ollama', base: ollamaUrl, models: second.models };
    throw new Error(`No model server is running. Start llama-server (or Strata) at ${s.serverUrl} or Ollama at ${ollamaUrl}.`);
  }

  /** The answer model name for the picked server. */
  function pickChatModel(server, s) {
    if (s.chatModel) return s.chatModel;
    const names = server.models.map((m) => m.name);
    if (server.backend === 'openai') {
      if (!names.length) throw new Error('the model server has no models loaded');
      return names[0];
    }
    if (names.includes(PREFERRED_OLLAMA_CHAT)) return PREFERRED_OLLAMA_CHAT;
    const chat = names.find((n) => !n.includes('embed') && !n.includes('bge'));
    if (!chat) throw new Error('no chat model installed in Ollama');
    return chat;
  }

  /** {backend, base, model, visionModel, models} for this request. */
  async function resolve(signal) {
    const server = await pickServer(signal);
    const s = getSettings();
    const model = pickChatModel(server, s);
    return { backend: server.backend, base: server.base, model, visionModel: s.visionModel || model, models: server.models };
  }

  /** One chat: req = {role:'chat'|'vision', messages, options, think, signal}; returns {content, thinking, finish, model, backend}. */
  async function chat(req, { onToken } = {}) {
    const r = await resolve(req.signal);
    const model = req.role === 'vision' ? r.visionModel : r.model;
    const args = { base: r.base, model, messages: req.messages, options: req.options, think: req.think, signal: req.signal };
    const out = r.backend === 'openai'
      ? await openai.chat(args, { fetchFn, onToken })
      : await ollama.chat(args, { fetchFn, onToken });
    return { ...out, model, backend: r.backend };
  }

  /** Embeddings: the embedding server when one is set, otherwise Ollama. {gpu} only matters for Ollama. */
  async function embed(texts, signal, { gpu = false } = {}) {
    throwIfCancelled(signal);
    const s = getSettings();
    if (s.embedUrl) return openai.embed(texts, { base: s.embedUrl, model: s.embedModel, fetchFn, signal });
    return ollama.embed(texts, { base: ollamaUrl, model: s.embedModel, gpu, fetchFn, signal });
  }

  /** For the window: {ok:true, backend, base, model, visionModel, models} or {ok:false, error}. */
  async function status() {
    try {
      const r = await resolve();
      return { ok: true, backend: r.backend, base: r.base, model: r.model, visionModel: r.visionModel, models: r.models.map((m) => m.name) };
    } catch (e) {
      return { ok: false, error: String(e.message || e) };
    }
  }

  return { resolve, chat, embed, status };
}

module.exports = { createBackend };
