// Downloads Kiwix archives listed in kb/sources.json, resumable, and checks the SHA-256 from the Kiwix metalink.
// Usage: node tools/get-zim.js [name ...]   (no names = all packs marked "pack": 1)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const SOURCES = JSON.parse(fs.readFileSync(path.join(ROOT, 'kb', 'sources.json'), 'utf8'));
const OUT = path.join(ROOT, 'kb', 'zim');

/** Reads {url, sha256, size} from a Kiwix .meta4 metalink. */
function parseMeta4(xml) {
  const sha = (xml.match(/<hash type="sha-256">([0-9a-f]{64})<\/hash>/) || [])[1];
  const size = Number((xml.match(/<size>(\d+)<\/size>/) || [])[1]);
  const url = (xml.match(/<url[^>]*>(https?:\/\/[^<]+\.zim)<\/url>/) || [])[1];
  return { sha256: sha, size, url };
}

async function sha256File(file) {
  const h = crypto.createHash('sha256');
  await new Promise((res, rej) => fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', res).on('error', rej));
  return h.digest('hex');
}

async function fetchOne(src) {
  const meta = parseMeta4(await (await fetch(src.meta4, { redirect: 'follow' })).text());
  if (!meta.url || !meta.sha256 || !meta.size) throw new Error(`${src.name}: bad metalink`);
  const file = path.join(OUT, path.basename(meta.url));
  fs.mkdirSync(OUT, { recursive: true });
  let have = fs.existsSync(file) ? fs.statSync(file).size : 0;
  if (have === meta.size && (await sha256File(file)) === meta.sha256) return { name: src.name, file, status: 'already ok' };
  if (have > meta.size) { fs.rmSync(file); have = 0; }
  const res = await fetch(meta.url, { redirect: 'follow', headers: have ? { Range: `bytes=${have}-` } : {} });
  if (!(res.status === 200 || res.status === 206)) throw new Error(`${src.name}: HTTP ${res.status}`);
  if (res.status === 200) have = 0;
  const ws = fs.createWriteStream(file, { flags: have ? 'a' : 'w' });
  let got = have;
  let lastLog = 0;
  for await (const chunk of res.body) {
    if (!ws.write(chunk)) await new Promise((r) => ws.once('drain', r)); // wait for the disk, so memory stays small
    got += chunk.length;
    if (Date.now() - lastLog > 30000) { lastLog = Date.now(); process.stderr.write(`  ${src.name}: ${(got / 2 ** 30).toFixed(1)} of ${(meta.size / 2 ** 30).toFixed(1)} GiB (${Math.round((got / meta.size) * 100)}%)\n`); }
  }
  await new Promise((r) => ws.end(r));
  if ((await sha256File(file)) !== meta.sha256) { fs.rmSync(file); throw new Error(`${src.name}: checksum mismatch, file removed`); }
  return { name: src.name, file, status: 'downloaded', mb: Math.round(meta.size / 1048576) };
}

async function main(names) {
  const list = SOURCES.sources.filter((s) => (names.length ? names.includes(s.name) : s.pack === 1));
  if (!list.length) { console.error('nothing to download'); return 1; }
  let failed = 0;
  for (const src of list) {
    let done = false;
    for (let attempt = 1; attempt <= 5 && !done; attempt += 1) { // a broken connection resumes from the bytes already on disk
      try {
        console.log(JSON.stringify(await fetchOne(src)));
        done = true;
      } catch (e) {
        console.log(JSON.stringify({ name: src.name, attempt, error: e.message }));
        if (/checksum/.test(e.message)) break;
        await new Promise((r) => setTimeout(r, 15000));
      }
    }
    if (!done) failed += 1;
  }
  return failed ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((c) => process.exit(c));
module.exports = { parseMeta4 };
