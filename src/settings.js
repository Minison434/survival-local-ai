// The few settings the owner can change, saved in data/settings.json. Bad values fall back to the defaults.
const fs = require('fs');
const path = require('path');

const MODEL_NAME = /^[\w.:/+-]{1,200}$/;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

const SCHEMA = [
  { key: 'language', type: 'choice', options: ['auto', 'en', 'ru'], default: 'auto', title: 'Interface language', description: 'auto: Russian if the system language is Russian, otherwise English.' },
  { key: 'backend', type: 'choice', options: ['auto', 'openai', 'ollama'], default: 'auto', title: 'Model server', description: 'auto: the server at Server URL if it runs, otherwise Ollama.' },
  { key: 'serverUrl', type: 'url', default: 'http://127.0.0.1:8080/v1', title: 'Server URL (OpenAI protocol)', description: 'llama-server or Strata on this computer. Only 127.0.0.1, localhost or [::1].' },
  { key: 'chatModel', type: 'model', default: '', title: 'Answer model', description: 'Writes the answers from the library sources. Empty = the first model the server lists.' },
  { key: 'visionModel', type: 'model', default: '', title: 'Photo model', description: 'Looks at photos (must understand pictures). Empty = the answer model.' },
  { key: 'embedModel', type: 'model', default: 'bge-m3', title: 'Search model', description: 'Turns questions and pages into vectors. Changing it needs the library to be indexed again.' },
  { key: 'embedUrl', type: 'url', default: '', title: 'Embedding server URL', description: 'Empty = embeddings through Ollama. Same address rules as Server URL.' },
  { key: 'topK', type: 'number', default: 8, min: 2, max: 16, title: 'Sources per answer', description: 'How many library passages go to the model.' },
  { key: 'num_ctx', type: 'number', default: 8192, min: 2048, max: 32768, title: 'Context size (tokens)', description: 'Bigger remembers more but needs more video memory.' },
  { key: 'gpuIndexing', type: 'boolean', default: false, title: 'Index on the graphics card', description: 'Much faster indexing, but takes video memory from other programs.' },
];

const defaults = () => Object.fromEntries(SCHEMA.map((s) => [s.key, s.default]));

/** An address on this computer (http/https, no login), without trailing slashes; '' when not allowed. */
function cleanUrl(value) {
  let u;
  try { u = new URL(value); } catch { return ''; }
  if (!['http:', 'https:'].includes(u.protocol) || !LOOPBACK.has(u.hostname) || u.username || u.password) return '';
  return value.replace(/\/+$/, '');
}

function normalize(input) {
  const values = defaults();
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  for (const s of SCHEMA) {
    const v = src[s.key];
    // an empty value is allowed only where the default is empty (answer and photo models, embedding server)
    if (s.type === 'model' && typeof v === 'string' && v.trim() === '' && s.default === '') values[s.key] = '';
    else if (s.type === 'model' && typeof v === 'string' && MODEL_NAME.test(v.trim())) values[s.key] = v.trim();
    else if (s.type === 'url' && typeof v === 'string' && v.trim() === '' && s.default === '') values[s.key] = '';
    else if (s.type === 'url' && typeof v === 'string' && cleanUrl(v.trim())) values[s.key] = cleanUrl(v.trim());
    else if (s.type === 'choice' && s.options.includes(v)) values[s.key] = v;
    else if (s.type === 'number' && typeof v === 'number' && Number.isFinite(v)) values[s.key] = Math.min(s.max, Math.max(s.min, Math.round(v)));
    else if (s.type === 'boolean' && typeof v === 'boolean') values[s.key] = v;
  }
  return values;
}

function load(file) {
  try { return normalize(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { return defaults(); }
}

function save(file, input) {
  const values = normalize(input);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(values, null, 2)}\n`);
  return values;
}

module.exports = { SCHEMA, defaults, normalize, load, save };
