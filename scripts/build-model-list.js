'use strict';
// Dev tool: builds model-list/livetext-models.json from model-list/sources.json.
//   --pin    resolve revision "main" to the current Hugging Face commit and rewrite sources.json
//   --fetch  download every source file into test-data/model-cache/<id>/ and write files.json
//   (none)   assemble the list from sources, file facts, model-list/results/<id>__<code>.json and LANGUAGES
// results/<id>__<code>.json (written by eval-language.js) hold { model, language, score, emptyLines,
// wrongScriptLines, forcedBreakLoss, noiseWords, rssPeakMB, ... }. Exits non-zero, naming the failures, when anything is missing or fails.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const { passes } = require('./lib/pass-rule');
const { LANGUAGES } = require('../ai/languages.js');
const { parseModelList, LIST_SCHEMA } = require('../ai/model-list.js');
const { ENDPOINT, KNOWN_KINDS } = require('../ai/engines/builtin.js');

const ROOT = path.join(__dirname, '..');
const SOURCES = path.join(ROOT, 'model-list', 'sources.json');
const RESULTS_DIR = path.join(ROOT, 'model-list', 'results');
const LICENCES_DIR = path.join(ROOT, 'model-list', 'licences');
const OUTPUT = path.join(ROOT, 'model-list', 'livetext-models.json');
const HE_ID = 'he-ivrit-zipformer2';
const SCORE_TEST = 'FLEURS read speech';
const LICENCE_NAME = 'LICENCE.txt';
const REV_RE = /^[0-9a-f]{40}$/;
const UA = { 'User-Agent': 'LiveText-dev' };

function modelCacheDir(id) { return path.join(ROOT, 'test-data', 'model-cache', id); }

function fileNames(source) {
  const c = source.config;
  return [c.encoder, c.decoder, c.joiner, c.tokens];
}

// The OfflineModel the app (and the evaluation harness) runs for one language of a source.
function sourceToModel(source, dir, language) {
  const c = source.config;
  const config = { encoder: c.encoder, decoder: c.decoder, joiner: c.joiner, tokens: c.tokens, featureDim: c.featureDim };
  if (c.modelType) config.modelType = c.modelType;
  config.endpoint = { ...ENDPOINT, ...(c.endpoint || {}) };
  const v = source.languages[language];
  return {
    id: source.id, version: source.version, dir, kind: source.kind, config,
    textCase: source.textCase, language, languageValue: v === undefined ? null : v,
  };
}

function licenceUrl(source) {
  return 'https://onque.io/downloads/livetext-licence-' + source.licence.file + '.txt';
}

function round50Up(n) { return Math.ceil(n / 50) * 50; }

// fileFacts[id][name] = { size, sha256 }, including LICENCE.txt. results[id][lang] = result.
function assembleList(sources, fileFacts, results, languages, opts) {
  const heId = (opts && opts.heId) || HE_ID;
  const failures = [];
  const heResult = results && results[heId] && results[heId].he;
  const bar = heResult && typeof heResult.score === 'number' ? heResult.score : null;
  if (bar === null) failures.push(`no bar: results for ${heId} on he are missing`);
  const models = [];

  for (const s of sources) {
    const myFailures = [];
    const fail = (m) => myFailures.push(`${s.id}: ${m}`);
    if (!REV_RE.test(String(s.revision))) fail(`revision "${s.revision}" is not pinned (run --pin)`);
    const facts = (fileFacts && fileFacts[s.id]) || {};
    const names = fileNames(s);
    for (const n of [...names, LICENCE_NAME]) if (!facts[n]) fail(`no file facts for ${n} (run --fetch)`);

    const langs = {};
    const score = {};
    const tested = {};
    let rss = 0;
    for (const [code, value] of Object.entries(s.languages)) {
      const r = results && results[s.id] && results[s.id][code];
      if (!r) { fail(`result for ${code} is missing`); continue; }
      if (r.revision !== s.revision) { fail(`${code} result was run on revision ${r.revision}, sources.json pins ${s.revision}`); continue; }
      if (bar !== null) {
        const p = passes(r, bar);
        if (!p.ok) { fail(`${code} fails: ${p.reasons.join('; ')}`); continue; }
      }
      langs[code] = value;
      score[code] = { test: SCORE_TEST, value: Math.round(r.score) };
      tested[code] = !!(s.realShowTested && s.realShowTested[code]);
      if (typeof r.rssPeakMB === 'number' && r.rssPeakMB > rss) rss = r.rssPeakMB;
    }
    failures.push(...myFailures);
    if (myFailures.length || Object.keys(langs).length === 0) continue;

    const prefix = `https://huggingface.co/${s.repo}/resolve/${s.revision}/${s.pathPrefix || ''}`;
    const files = names.map((n) => ({ name: n, url: prefix + n, size: facts[n].size, sha256: facts[n].sha256 }));
    files.push({ name: LICENCE_NAME, url: licenceUrl(s), size: facts[LICENCE_NAME].size, sha256: facts[LICENCE_NAME].sha256 });
    const total = files.reduce((a, f) => a + f.size, 0);
    const config = { encoder: s.config.encoder, decoder: s.config.decoder, joiner: s.config.joiner, tokens: s.config.tokens, featureDim: s.config.featureDim };
    if (s.config.modelType) config.modelType = s.config.modelType;
    if (s.config.endpoint) config.endpoint = { ...ENDPOINT, ...s.config.endpoint };

    models.push({
      id: s.id, version: s.version, kind: s.kind, tier: s.tier,
      languages: langs, files, config,
      textCase: s.textCase, punctuation: s.punctuation,
      source: { name: s.source.name, url: s.source.url },
      licence: { name: s.licence.name, url: s.licence.url, file: LICENCE_NAME },
      downloadMB: Math.round(total / 1e6),
      memoryMB: round50Up(rss),
      score, realShowTested: tested,
    });
  }

  const list = { schema: LIST_SCHEMA, languages, models };
  return { list, failures };
}

// ---- file helpers (network and disk, used only by the CLI) ----

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

const API_TIMEOUT_MS = 30000;
const STALL_MS = 60000;

async function apiJson(url, fetchFn) {
  const res = await fetchFn(url, { headers: UA, signal: AbortSignal.timeout(API_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res.json();
}

async function pin(fetchFn = fetch) {
  const sources = readJson(SOURCES);
  for (const s of sources) {
    if (REV_RE.test(s.revision)) { console.log(`${s.id}: already pinned ${s.revision}`); continue; }
    const info = await apiJson(`https://huggingface.co/api/models/${s.repo}`, fetchFn);
    if (!REV_RE.test(String(info.sha))) throw new Error(`${s.id}: no commit sha for ${s.repo}`);
    const have = new Set((info.siblings || []).map((x) => x.rfilename));
    for (const n of fileNames(s)) {
      if (!have.has((s.pathPrefix || '') + n)) throw new Error(`${s.id}: ${s.pathPrefix || ''}${n} is not in ${s.repo}`);
    }
    s.revision = info.sha;
    console.log(`${s.id}: pinned ${s.revision}`);
  }
  fs.writeFileSync(SOURCES, JSON.stringify(sources, null, 2) + '\n');
}

// Size and LFS sha256 the Hugging Face API reports for each file at the pinned revision.
async function treeFacts(s, fetchFn) {
  const dir = (s.pathPrefix || '').replace(/\/$/, '');
  const url = `https://huggingface.co/api/models/${s.repo}/tree/${s.revision}` + (dir ? '/' + dir : '');
  const list = await apiJson(url, fetchFn);
  const out = {};
  for (const e of Array.isArray(list) ? list : []) {
    if (e && e.type !== 'directory') out[e.path] = { size: e.size, oid: e.lfs && e.lfs.oid };
  }
  return out;
}

// Streams url to dest, hashing as it goes. Aborts when no bytes arrive for stallMs. Verifies the
// byte count against Content-Length (when the body is not content-encoded) and against the API
// size, and the sha256 against the API's LFS oid. On any failure dest is deleted and it throws.
async function downloadVerified(url, dest, expected, fetchFn = fetch, stallMs = STALL_MS) {
  const ctrl = new AbortController();
  const out = fs.createWriteStream(dest);
  const hash = crypto.createHash('sha256');
  let received = 0;
  try {
    const res = await fetchFn(url, { headers: UA, redirect: 'follow', signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    const it = res.body[Symbol.asyncIterator]();
    for (;;) {
      let timer;
      const stall = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(`stalled: no data for ${stallMs} ms from ${url}`)), stallMs); });
      let step;
      try { step = await Promise.race([it.next(), stall]); } finally { clearTimeout(timer); }
      if (step.done) break;
      const buf = Buffer.from(step.value);
      received += buf.length;
      hash.update(buf);
      if (!out.write(buf)) await new Promise((r) => out.once('drain', r));
    }
    await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
    const enc = res.headers.get('content-encoding');
    const len = res.headers.get('content-length');
    if ((!enc || enc === 'identity') && len !== null && Number(len) !== received) {
      throw new Error(`truncated download: got ${received} bytes, Content-Length ${len} for ${url}`);
    }
    if (expected && Number.isInteger(expected.size) && expected.size !== received) {
      throw new Error(`size mismatch: got ${received} bytes, Hugging Face lists ${expected.size} for ${url}`);
    }
    const sha = hash.digest('hex');
    if (expected && expected.oid && expected.oid !== sha) {
      throw new Error(`sha256 mismatch: got ${sha}, Hugging Face lists ${expected.oid} for ${url}`);
    }
    return { size: received, sha256: sha };
  } catch (err) {
    ctrl.abort();
    out.destroy();
    fs.rmSync(dest, { force: true });
    throw err;
  }
}

function writeFactsAtomic(factsFile, revision, files) {
  const tmp = factsFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify({ revision, files }, null, 2) + '\n');
  fs.renameSync(tmp, factsFile);
}

// Downloads one source into dir. Each file's facts are written to files.json as soon as it is done,
// so an interrupted run resumes. A cached file is trusted only when size and sha256 match the facts
// recorded for the same revision.
async function fetchSource(s, dir, opts = {}) {
  const fetchFn = opts.fetchFn || fetch;
  if (!REV_RE.test(s.revision)) throw new Error(`${s.id}: not pinned, run --pin first`);
  fs.mkdirSync(dir, { recursive: true });
  const factsFile = path.join(dir, 'files.json');
  let old = {};
  try { const j = readJson(factsFile); if (j.revision === s.revision) old = j.files || {}; } catch (_) { /* none */ }
  const files = {};
  let tree = null;
  for (const n of fileNames(s)) {
    const dest = path.join(dir, n);
    const prev = old[n];
    let ok = false;
    try { ok = !!prev && fs.statSync(dest).size === prev.size && (await sha256File(dest)) === prev.sha256; } catch (_) { ok = false; }
    if (ok) {
      files[n] = { size: prev.size, sha256: prev.sha256 };
      if (!opts.quiet) console.log(`${s.id}: ${n} cached`);
    } else {
      if (!opts.quiet) console.log(`${s.id}: downloading ${n}`);
      if (!tree) tree = await treeFacts(s, fetchFn);
      const exp = tree[(s.pathPrefix || '') + n];
      if (!exp) throw new Error(`${s.id}: ${(s.pathPrefix || '') + n} is not in the ${s.revision} tree`);
      const tmp = dest + '.partial';
      files[n] = await downloadVerified(`https://huggingface.co/${s.repo}/resolve/${s.revision}/${s.pathPrefix || ''}${n}`, tmp, exp, fetchFn, opts.stallMs);
      fs.renameSync(tmp, dest);
    }
    writeFactsAtomic(factsFile, s.revision, files);
  }
  return files;
}

async function fetchAll() {
  const sources = readJson(SOURCES);
  for (const s of sources) {
    const files = await fetchSource(s, modelCacheDir(s.id));
    const total = Object.values(files).reduce((a, f) => a + f.size, 0);
    console.log(`${s.id}: ${total} bytes`);
  }
}

// Reads every *__*.json in dir into { [model]: { [language]: result } }. The file's own model and
// language fields win; the file name <id>__<code>.json is the fallback.
function loadResults(dir) {
  const out = {};
  let names = [];
  try { names = fs.readdirSync(dir); } catch (_) { return out; }
  for (const n of names) {
    if (!/^.+__.+\.json$/.test(n)) continue;
    let r;
    try { r = readJson(path.join(dir, n)); } catch (_) { continue; }
    if (!r || typeof r !== 'object') continue;
    const m = n.slice(0, -5).split('__');
    const model = typeof r.model === 'string' && r.model ? r.model : m[0];
    const language = typeof r.language === 'string' && r.language ? r.language : m[1];
    (out[model] = out[model] || {})[language] = r;
  }
  return out;
}

function loadInputs(sources) {
  const fileFacts = {};
  const results = loadResults(RESULTS_DIR);
  const problems = [];
  for (const s of sources) {
    try {
      const j = readJson(path.join(modelCacheDir(s.id), 'files.json'));
      if (j.revision !== s.revision) problems.push(`${s.id}: cached files are for another revision (run --fetch)`);
      fileFacts[s.id] = { ...j.files };
    } catch (_) { fileFacts[s.id] = {}; }
    try {
      const buf = fs.readFileSync(path.join(LICENCES_DIR, s.licence.file + '.txt'));
      fileFacts[s.id][LICENCE_NAME] = { size: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
    } catch (_) { problems.push(`${s.id}: licence text ${s.licence.file}.txt is missing`); }
  }
  return { fileFacts, results, problems };
}

function build() {
  const sources = readJson(SOURCES);
  const { fileFacts, results, problems } = loadInputs(sources);
  const { list, failures } = assembleList(sources, fileFacts, results, LANGUAGES);
  const all = [...problems, ...failures];
  if (all.length) {
    console.error('Model list not written. Failures:\n  ' + all.join('\n  '));
    process.exit(1);
  }
  const p = parseModelList(list, { knownKinds: KNOWN_KINDS, maxSchema: LIST_SCHEMA });
  if (!p.ok || p.skipped.length) {
    console.error('Assembled list does not parse cleanly: ' + JSON.stringify(p.skipped));
    process.exit(1);
  }
  fs.writeFileSync(OUTPUT, JSON.stringify(list, null, 2) + '\n');
  console.log(`Wrote ${OUTPUT} with ${list.models.length} models.`);
}

if (require.main === module) {
  const arg = process.argv[2];
  const run = arg === '--pin' ? pin() : arg === '--fetch' ? fetchAll() : Promise.resolve(build());
  run.catch((err) => { console.error(err.message); process.exit(1); });
}

module.exports = { fetchSource, downloadVerified, loadResults, assembleList, modelCacheDir, sourceToModel };
