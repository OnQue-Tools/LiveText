'use strict';
// Dev tool: runs one (model, language) pair, or all pairs of model-list/sources.json, through the
// app's real offline engine (including its volume levelling) over the FLEURS test set.
//   node scripts/eval-language.js --model <id> --lang <code> [--threads 2] [--limit N] [--no-levelling] [--out <file>]
//   node scripts/eval-language.js --all [--jobs 3] [--skip-existing]
// Each run writes model-list/results/<id>__<code>.json. Runs with --limit, --no-levelling or --threads
// other than 2 are debugging runs and go to test-data/eval-debug/ instead, unless --out says otherwise.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const { FLEURS, CER_LANGS } = require('./lib/fleurs');
const { align } = require('./lib/align');
const { scriptViolations } = require('./lib/scripts');

const ROOT = path.join(__dirname, '..');
const SOURCES = path.join(ROOT, 'model-list', 'sources.json');
const RESULTS_DIR = path.join(ROOT, 'model-list', 'results');
const DEBUG_DIR = path.join(ROOT, 'test-data', 'eval-debug');
const RATE = 16000;
const CHUNK = RATE / 10; // 100 ms
const DIGIT = /[0-9٠-٩०-९]/;
const LANG_TAG = /<[a-z]{2,3}(-[A-Za-z0-9]{2,8})?>/g;

// ---- text ----

function tokenise(text, code) {
  const t = String(text || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(LANG_TAG, ' ')
    .replace(/[֑-ׇ]/g, '')
    .replace(/[\p{P}\p{S}]/gu, ' ');
  if (CER_LANGS.includes(code)) return Array.from(t.replace(/\s+/g, ''));
  return t.split(/\s+/).filter(Boolean);
}

function errorCount(ops) { return ops.reduce((n, o) => n + (o.op === 'eq' ? 0 : 1), 0); }

// ---- audio ----

const silence = (sec) => new Float32Array(Math.round(sec * RATE));

function concat(parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function noise(sec, rms) {
  let s = 12345;
  const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const out = new Float32Array(Math.round(sec * RATE));
  for (let i = 0; i < out.length; i++) {
    out[i] = rms * Math.sqrt(-2 * Math.log(1 - rnd())) * Math.cos(2 * Math.PI * rnd());
  }
  return out;
}

// ---- engine run ----

// The native recognizer is freed only after a collection and a turn of the event loop.
async function settle() {
  if (!global.gc) return;
  global.gc();
  await new Promise((r) => setImmediate(r));
  global.gc();
}

let peakRss = 0;
const sampleRss = () => { const r = process.memoryUsage().rss; if (r > peakRss) peakRss = r; };

// Feeds samples in 100 ms chunks, then finishes. Returns the final phrases with the time (seconds
// of audio fed) at which each ended, and how long the engine took.
function runEngine(sherpa, createBuiltinEngine, model, samples, opts) {
  const engine = createBuiltinEngine({ sherpa, model, threads: opts.threads, levelling: opts.levelling });
  const finals = [];
  let fed = 0;
  let finishing = false;
  let failure = null;
  engine.on('final', (e) => finals.push({ text: e.text, at: fed, viaFinish: finishing }));
  engine.on('error', (e) => { failure = e; });
  sampleRss();
  const t0 = process.hrtime.bigint();
  let n = 0;
  for (let p = 0; p < samples.length; p += CHUNK) {
    const part = samples.subarray(p, p + CHUNK);
    fed += part.length / RATE;
    engine.pushAudio(part, RATE);
    if (++n % 20 === 0) sampleRss();
  }
  finishing = true;
  engine.finish();
  const cpuSec = Number(process.hrtime.bigint() - t0) / 1e9;
  engine.close();
  sampleRss();

  if (failure) throw failure;
  return { finals, text: finals.map((f) => f.text).join(' ').trim(), cpuSec, audioSec: samples.length / RATE };
}

// ---- forced breaks ----

// Reference position (count of reference tokens consumed) once `hypCount` hypothesis tokens are consumed.
function refPosAtHyp(ops, hypCount) {
  if (hypCount <= 0) return 0;
  let hyp = 0;
  let ref = 0;
  for (const o of ops) {
    if (o.r !== null) ref++;
    if (o.h !== null) hyp++;
    if (hyp >= hypCount) return ref;
  }
  return ref;
}

function deletionsNear(ops, pos) {
  let n = 0;
  for (const o of ops) if (o.op === 'del' && o.r >= pos - 3 && o.r < pos + 3) n++;
  return n;
}

// ---- one pair ----

async function evaluate(source, code, opts) {
  const sherpa = require('sherpa-onnx-node');
  const { createBuiltinEngine } = require('../ai/engines/builtin');
  const { readWav } = require('../ai/wav');
  const { modelCacheDir, sourceToModel } = require('./build-model-list');

  const fleurs = FLEURS[code];
  if (!fleurs) throw new Error('no FLEURS code for ' + code);
  const dataDir = path.join(ROOT, 'test-data', 'fleurs', fleurs);
  let refs = JSON.parse(fs.readFileSync(path.join(dataDir, 'refs.json'), 'utf8'));
  if (opts.limit) refs = refs.slice(0, opts.limit);
  const cer = CER_LANGS.includes(code);

  const model = sourceToModel(source, modelCacheDir(source.id), code);
  const modelB = { ...model, config: { ...model.config, endpoint: { ...model.config.endpoint, rule3: 600 } } };
  const rule3 = model.config.endpoint.rule3;
  const run = async (m, samples) => { const r = runEngine(sherpa, createBuiltinEngine, m, samples, opts); await settle(); return r; };

  const wavs = refs.map((r) => {
    const w = readWav(path.join(dataDir, 'wav', r.file));
    if (w.sampleRate !== RATE) throw new Error(`${r.file}: sample rate ${w.sampleRate}, need ${RATE}`);
    return w.samples;
  });

  // Per recording.
  const items = [];
  let cpu = 0;
  let audio = 0;
  const agg = { all: { err: 0, len: 0 }, nodigit: { err: 0, len: 0 } };
  let emptyLines = 0;
  let wrongScriptLines = 0;
  const wrongScriptExamples = [];
  for (let i = 0; i < refs.length; i++) {
    const r = refs[i];
    const res = await run(model, concat([silence(0.3), wavs[i], silence(1.5)]));
    cpu += res.cpuSec;
    audio += res.audioSec;
    const refTok = tokenise(r.norm, code);
    const hypTok = tokenise(res.text, code);
    const errors = errorCount(align(refTok, hypTok));
    const hasDigit = DIGIT.test(r.raw);
    agg.all.err += errors; agg.all.len += refTok.length;
    if (!hasDigit) { agg.nodigit.err += errors; agg.nodigit.len += refTok.length; }
    const empty = res.text === '';
    if (empty) emptyLines++;
    const bad = scriptViolations(res.text, code);
    if (bad.length) {
      wrongScriptLines++;
      if (wrongScriptExamples.length < 5) wrongScriptExamples.push({ file: r.file, letters: bad.join(''), text: res.text });
    }
    items.push({ file: r.file, ref: r.norm, hyp: res.text, errors, refLen: refTok.length, hasDigit, empty, wrongScript: bad.length > 0 });
    process.stderr.write(`\r${source.id} ${code} ${i + 1}/${refs.length}`);
  }

  // Forced breaks: groups of 6 recordings joined with 0.3 s gaps, endpoint rules as the model has
  // them (A) and with rule3 600 (B).
  const GROUP = 6;
  let forcedBreaks = 0;
  let forcedBreakLoss = 0;
  const groupCount = Math.floor(refs.length / GROUP);
  for (let g = 0; g < groupCount; g++) {
    const idx = Array.from({ length: GROUP }, (_, k) => g * GROUP + k);
    const parts = [silence(0.3)];
    idx.forEach((i) => parts.push(wavs[i], silence(0.3)));
    parts.push(silence(1.2));
    const audioG = concat(parts);
    const refTok = idx.flatMap((i) => tokenise(refs[i].norm, code));
    const A = await run(model, audioG);
    const B = await run(modelB, audioG);
    const opsA = align(refTok, tokenise(A.text, code));
    const opsB = align(refTok, tokenise(B.text, code));
    let hypCount = 0;
    let prevAt = 0;
    for (const f of A.finals) {
      hypCount += tokenise(f.text, code).length;
      const length = f.at - prevAt;
      prevAt = f.at;
      if (f.viaFinish || length < rule3 - 0.2) continue;
      forcedBreaks++;
      const pos = refPosAtHyp(opsA, hypCount);
      forcedBreakLoss += Math.max(0, deletionsNear(opsA, pos) - deletionsNear(opsB, pos));
    }
    process.stderr.write(`\r${source.id} ${code} groups ${g + 1}/${groupCount}   `);
  }

  // Noise: the first recording followed by 30 s of white noise (RMS 0.002) or by 30 s of silence.
  const head = [silence(0.3), wavs[0]];
  const withNoise = await run(model, concat([...head, noise(30, 0.002)]));
  const withSilence = await run(model, concat([...head, silence(30)]));
  const noiseWords = Math.max(0, tokenise(withNoise.text, code).length - tokenise(withSilence.text, code).length);

  const rate = (a) => (a.len ? Math.round((a.err / a.len) * 10000) / 100 : null);
  process.stderr.write('\n');
  return {
    model: source.id, language: code, revision: source.revision,
    metric: cer ? 'CER' : 'WER', utterances: refs.length,
    score: rate(agg.nodigit), scoreAll: rate(agg.all),
    emptyLines, wrongScriptLines, wrongScriptExamples,
    forcedBreaks, forcedBreakLoss, noiseWords,
    rtf: audio ? Math.round((cpu / audio) * 1000) / 1000 : null,
    rssPeakMB: Math.round(peakRss / 1048576),
    threads: opts.threads, levelling: opts.levelling, limit: opts.limit || null,
    items,
  };
}

// ---- CLI ----

function parseArgs(argv) {
  const o = { threads: 2, levelling: true, jobs: 3 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model') o.model = argv[++i];
    else if (a === '--lang') o.lang = argv[++i];
    else if (a === '--threads') o.threads = Number(argv[++i]);
    else if (a === '--limit') o.limit = Number(argv[++i]);
    else if (a === '--jobs') o.jobs = Number(argv[++i]);
    else if (a === '--out') o.out = argv[++i];
    else if (a === '--no-levelling') o.levelling = false;
    else if (a === '--all') o.all = true;
    else if (a === '--skip-existing') o.skipExisting = true;
    else throw new Error('unknown argument ' + a);
  }
  return o;
}

function pairs(sources) {
  const out = [];
  for (const s of sources) for (const code of Object.keys(s.languages)) out.push({ id: s.id, code });
  return out;
}

function runAll(sources, opts) {
  let todo = pairs(sources);
  if (opts.skipExisting) {
    todo = todo.filter((p) => {
      try {
        const r = JSON.parse(fs.readFileSync(path.join(RESULTS_DIR, `${p.id}__${p.code}.json`), 'utf8'));
        return r.revision !== sources.find((s) => s.id === p.id).revision;
      } catch (_) { return true; }
    });
  }
  console.log(`${todo.length} pairs, ${opts.jobs} at a time`);
  const failed = [];
  let next = 0;
  let active = 0;
  return new Promise((resolve) => {
    const launch = () => {
      while (active < opts.jobs && next < todo.length) {
        const p = todo[next++];
        active++;
        const t0 = Date.now();
        const child = spawn(process.execPath, ['--expose-gc', __filename, '--model', p.id, '--lang', p.code, '--threads', String(opts.threads)], { stdio: ['ignore', 'inherit', 'ignore'] });
        child.on('exit', (code) => {
          active--;
          console.log(`${code === 0 ? 'done  ' : 'FAILED'} ${p.id} ${p.code} (${Math.round((Date.now() - t0) / 1000)} s)`);
          if (code !== 0) failed.push(p);
          if (next >= todo.length && active === 0) resolve(failed);
          else launch();
        });
      }
      if (!todo.length) resolve(failed);
    };
    launch();
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.all && !global.gc) { // needs --expose-gc to free recognizers between runs
    const r = require('child_process').spawnSync(process.execPath, ['--expose-gc', __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exit(r.status === null ? 1 : r.status);
  }
  const sources = JSON.parse(fs.readFileSync(SOURCES, 'utf8'));
  if (opts.all) {
    const failed = await runAll(sources, opts);
    if (failed.length) {
      console.error('Failed pairs: ' + failed.map((p) => `${p.id}/${p.code}`).join(', '));
      process.exit(1);
    }
    return;
  }
  if (!opts.model || !opts.lang) {
    console.error('Usage: node scripts/eval-language.js --model <id> --lang <code> [--threads 2] [--limit N] [--no-levelling] [--out <file>] | --all [--jobs 3] [--skip-existing]');
    process.exit(2);
  }
  const source = sources.find((s) => s.id === opts.model);
  if (!source) throw new Error('unknown model ' + opts.model);
  if (!(opts.lang in source.languages)) throw new Error(`${opts.model} has no language ${opts.lang} in sources.json`);
  const result = await evaluate(source, opts.lang, opts);
  const debug = !!opts.limit || !opts.levelling || opts.threads !== 2;
  const file = opts.out || path.join(debug ? DEBUG_DIR : RESULTS_DIR, `${source.id}__${opts.lang}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result, null, 1) + '\n');
  const { items, ...head } = result;
  delete head.wrongScriptExamples;
  console.log(JSON.stringify(head) + ' -> ' + file);
}

if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });

module.exports = { tokenise, refPosAtHyp, deletionsNear };
