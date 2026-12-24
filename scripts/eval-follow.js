'use strict';
// Dev tool, the voice follow release gate (spec docs/specs/2026-11-15-voice-follow-design.md
// section 6): runs the app's real offline engine over test audio and feeds its partials and
// finals, timed by the seconds of audio fed so far, to the voice follow aligner.
//   node scripts/eval-follow.js --model <id> --lang <code> [--scenario all] [--write-wav <dir>]
//   node scripts/eval-follow.js --show
// Scenarios use different FLEURS sentences (test-data/fleurs, see fetch-test-set.js) joined with
// 0.6 s gaps; each sentence's span starts at its speech onset. --show reads
// test-assets/show-16k.wav with test-assets/show-reference.txt as the script.
// Writes test-data/eval-follow/<model>__<lang>.json (<model>__<lang>__<scenario>.json for one
// scenario, he-ivrit-zipformer2__show.json for --show) and prints PASS, FAIL, ENGINE LIMIT or
// KNOWN LIMIT per gate. ENGINE LIMIT: the miss is caused only by the engine emitting no text in the
// window that decides the gate (the evidence line says which); for onRatio only while that leaves
// out at most 10% of the speech samples. KNOWN LIMIT: a miss ruled in KNOWN_LIMITS (spec section
// 6), within its ceiling. The show also checks when each quarter of the script is reached
// (showGates in lib/follow-score.js). Exits 1 on any FAIL.
// --write-wav also writes each scenario's audio and script (<lang>-<scenario>.wav and .txt).
const fs = require('fs');
const os = require('os');
const path = require('path');

const { FLEURS } = require('./lib/fleurs');
const { buildScenario, wordSentence, score, speechOnset, scenarioGates, statusOf, showGates, LAG } = require('./lib/follow-score');
const { tokenize } = require('../ai/follow-words');
const { createAligner, DEFAULTS } = require('../ai/follow-align');

const ROOT = path.join(__dirname, '..');
const SOURCES = path.join(ROOT, 'model-list', 'sources.json');
const OUT_DIR = path.join(ROOT, 'test-data', 'eval-follow');
const SHOW_WAV = path.join(ROOT, 'test-assets', 'show-16k.wav');
const SHOW_SCRIPT = path.join(ROOT, 'test-assets', 'show-reference.txt');
const SHOW_MODEL = 'he-ivrit-zipformer2';
const RATE = 16000;
const CHUNK = RATE / 10; // 100 ms
const GAP = 0.6; // silence between recordings, and before the first
const TAIL = 1.5; // silence after the last
const THREADS = 2; // the app's defaults
const LEVELLING = true;
const KINDS = ['straight', 'skip', 'adlib', 'repeat'];

// Ruled known limits (spec section 6): a miss listed here, up to its ceiling, doesn't fail the run.
const KNOWN_LIMITS = [
  {
    model: 'he-ivrit-zipformer2', lang: 'he', scenario: 'adlib', metric: 'recoverSec', ceiling: 6,
    reason: 'engine emitted nothing for the sentence before the ad-lib (and 68-77 s); resume is a far jump; ruled 2026-11-15, spec §6',
  },
];

const r3 = (x) => (x === null || x === undefined ? x : Math.round(x * 1000) / 1000);

// ---- audio ----

const silence = (s) => new Float32Array(Math.round(s * RATE));

function concat(parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function wavBytes(samples) {
  const dataBytes = samples.length * 2;
  const b = Buffer.alloc(44 + dataBytes);
  b.write('RIFF', 0, 'ascii');
  b.writeUInt32LE(36 + dataBytes, 4);
  b.write('WAVEfmt ', 8, 'ascii');
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20); // PCM
  b.writeUInt16LE(1, 22); // mono
  b.writeUInt32LE(RATE, 24);
  b.writeUInt32LE(RATE * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36, 'ascii');
  b.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i++) {
    b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), 44 + i * 2);
  }
  return b;
}

// The recordings of a plan in order, with GAP seconds of silence between them. Returns the audio
// and when each recording's speech plays: from its speech onset to the end of the clip.
function assemble(plan, wavOf) {
  const parts = [silence(GAP)];
  const spans = [];
  let at = GAP;
  plan.forEach((p, i) => {
    const w = wavOf(p.ref);
    const onset = speechOnset(w, RATE);
    spans.push({ start: at + onset, end: at + w.length / RATE, sentence: p.sentence, ref: p.ref, clipStart: at, onsetSec: onset });
    parts.push(w);
    at += w.length / RATE;
    const pause = i === plan.length - 1 ? TAIL : GAP;
    parts.push(silence(pause));
    at += pause;
  });
  return { samples: concat(parts), spans };
}

// ---- engine run ----

// The native recognizer is freed only after a collection and a turn of the event loop.
async function settle() {
  if (!global.gc) return;
  global.gc();
  await new Promise((r) => setImmediate(r));
  global.gc();
}

// Feeds samples in 100 ms chunks through a fresh engine into a fresh aligner. Every partial and
// final goes to hear(); every result whose word changed is a track point.
function follow(engineSetup, norms, samples) {
  const { sherpa, createBuiltinEngine, model } = engineSetup;
  const engine = createBuiltinEngine({ sherpa, model, threads: THREADS, levelling: LEVELLING });
  const aligner = createAligner(norms);
  const track = [];
  const events = [];
  let word = aligner.position();
  let fed = 0;
  let failure = null;
  const heard = (isFinal) => (e) => {
    const r = aligner.hear(e.text, isFinal);
    events.push({ t: r3(fed), type: isFinal ? 'final' : 'partial', text: e.text, word: r.word, kind: r.kind });
    if (r.word !== word) {
      track.push({ t: fed, word: r.word, kind: r.kind });
      word = r.word;
    }
  };
  engine.on('partial', heard(false));
  engine.on('final', heard(true));
  engine.on('error', (e) => { failure = e; });
  const t0 = process.hrtime.bigint();
  for (let p = 0; p < samples.length; p += CHUNK) {
    const part = samples.subarray(p, p + CHUNK);
    fed += part.length / RATE;
    engine.pushAudio(part, RATE);
  }
  engine.finish();
  const cpuSec = Number(process.hrtime.bigint() - t0) / 1e9;
  engine.close();
  if (failure) throw failure;
  return { track, events, audioSec: samples.length / RATE, cpuSec };
}

function loadEngine(source, code) {
  const sherpa = require('sherpa-onnx-node');
  const { createBuiltinEngine } = require('../ai/engines/builtin');
  const { modelCacheDir, sourceToModel } = require('./build-model-list');
  return { sherpa, createBuiltinEngine, model: sourceToModel(source, modelCacheDir(source.id), code) };
}

// ---- report ----

function machine() {
  const cpus = os.cpus();
  return {
    os: os.version() + ' ' + os.release(),
    cpu: cpus.length ? cpus[0].model.trim() : 'unknown',
    threads: cpus.length,
    ramGB: Math.round(os.totalmem() / 2 ** 30),
    node: process.version,
  };
}

function printGates(label, gates) {
  const show = (v) => (v === null ? 'never' : typeof v === 'number' ? String(r3(v)) : String(v));
  for (const g of gates) {
    console.log(`${label.padEnd(9)} ${g.name.padEnd(11)} ${show(g.value).padStart(7)}  ${g.rule.padEnd(8)} ${g.status}`);
    if (g.evidence) console.log(`${''.padEnd(9)} ${g.evidence}`);
  }
}

// ---- runs ----

async function runScenarios(source, code, opts) {
  const fleurs = FLEURS[code];
  if (!fleurs) throw new Error('no FLEURS code for ' + code);
  const dataDir = path.join(ROOT, 'test-data', 'fleurs', fleurs);
  const refs = JSON.parse(fs.readFileSync(path.join(dataDir, 'refs.json'), 'utf8'));
  const { readWav } = require('../ai/wav');
  const cache = new Map();
  const wavOf = (i) => {
    if (!cache.has(i)) {
      const w = readWav(path.join(dataDir, 'wav', refs[i].file));
      if (w.sampleRate !== RATE) throw new Error(`${refs[i].file}: sample rate ${w.sampleRate}, need ${RATE}`);
      cache.set(i, w.samples);
    }
    return cache.get(i);
  };
  const setup = loadEngine(source, code);
  const kinds = opts.scenario === 'all' ? KINDS : [opts.scenario];
  const scenarios = {};
  for (const kind of kinds) {
    const { script, plan } = buildScenario(refs, kind);
    const { samples, spans } = assemble(plan, wavOf);
    if (opts.writeWav) {
      fs.mkdirSync(opts.writeWav, { recursive: true });
      const base = path.join(opts.writeWav, `${code}-${kind}`);
      fs.writeFileSync(base + '.wav', wavBytes(samples));
      fs.writeFileSync(base + '.txt', script.join('\r\n') + '\r\n');
    }
    const norms = script.flatMap((s) => tokenize(s).map((t) => t.norm));
    const ws = wordSentence(script);
    const run = follow(setup, norms, samples);
    await settle();
    const metrics = score({ track: run.track, spans, wordSentence: ws });
    const known = KNOWN_LIMITS.filter((k) => k.model === source.id && k.lang === code && k.scenario === kind);
    const gates = scenarioGates({ kind, metrics, track: run.track, spans, wordSentence: ws, eventTimes: run.events.map((e) => e.t), known });
    scenarios[kind] = {
      metrics: { onRatio: r3(metrics.onRatio), falseJumps: metrics.falseJumps, adlibMoves: metrics.adlibMoves, recoverSec: r3(metrics.recoverSec) },
      gates, status: statusOf(gates),
      scriptWords: norms.length, audioSec: r3(run.audioSec), rtf: r3(run.cpuSec / run.audioSec),
      script, plan,
      spans: spans.map((s) => ({ ...s, start: r3(s.start), end: r3(s.end), clipStart: r3(s.clipStart), onsetSec: r3(s.onsetSec), firstWord: ws.indexOf(s.sentence), lastWord: ws.lastIndexOf(s.sentence) })),
      track: run.track.map((p) => ({ ...p, t: r3(p.t), sentence: ws[p.word] })),
      events: run.events,
    };
    process.stderr.write(`${source.id} ${code} ${kind} done\n`);
  }
  return { scenarios, status: statusOf(Object.values(scenarios).flatMap((s) => s.gates)) };
}

async function runShow(source) {
  const { readWav } = require('../ai/wav');
  const w = readWav(SHOW_WAV);
  if (w.sampleRate !== RATE) throw new Error(`${SHOW_WAV}: sample rate ${w.sampleRate}, need ${RATE}`);
  const norms = tokenize(fs.readFileSync(SHOW_SCRIPT, 'utf8')).map((t) => t.norm);
  const run = follow(loadEngine(source, 'he'), norms, w.samples);
  await settle();
  const { metrics: m, gates } = showGates({ track: run.track, words: norms.length, audioSec: run.audioSec });
  const quarters = Object.fromEntries(Object.entries(m.quarters).map(([q, t]) => [q, r3(t)]));
  return {
    show: {
      metrics: { reached: r3(m.reached), maxBack: m.maxBack, highest: m.highest, words: m.words, quarters },
      gates, status: statusOf(gates),
      audioSec: r3(run.audioSec), rtf: r3(run.cpuSec / run.audioSec),
      track: run.track.map((p) => ({ ...p, t: r3(p.t) })),
      events: run.events,
    },
    status: statusOf(gates),
  };
}

// ---- CLI ----

function parseArgs(argv) {
  const o = { scenario: 'all' };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model') o.model = argv[++i];
    else if (a === '--lang') o.lang = argv[++i];
    else if (a === '--scenario') o.scenario = argv[++i];
    else if (a === '--write-wav') o.writeWav = path.resolve(argv[++i]);
    else if (a === '--show') o.show = true;
    else throw new Error('unknown argument ' + a);
  }
  return o;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!global.gc) { // needs --expose-gc to free recognizers between runs
    const r = require('child_process').spawnSync(process.execPath, ['--expose-gc', __filename, ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exit(r.status === null ? 1 : r.status);
  }
  if (opts.show) { opts.model = SHOW_MODEL; opts.lang = 'he'; }
  if (!opts.model || !opts.lang || (opts.scenario !== 'all' && !KINDS.includes(opts.scenario))) {
    console.error('Usage: node scripts/eval-follow.js --model <id> --lang <code> [--scenario all|' + KINDS.join('|') + '] [--write-wav <dir>] | --show');
    process.exit(2);
  }
  const sources = JSON.parse(fs.readFileSync(SOURCES, 'utf8'));
  const source = sources.find((s) => s.id === opts.model);
  if (!source) throw new Error('unknown model ' + opts.model);
  if (!(opts.lang in source.languages)) throw new Error(`${opts.model} has no language ${opts.lang} in sources.json`);

  const body = opts.show ? await runShow(source) : await runScenarios(source, opts.lang, opts);
  const result = {
    model: source.id, language: opts.lang, revision: source.revision,
    date: new Date().toISOString(), machine: machine(), threads: THREADS, levelling: LEVELLING,
    aligner: { ...DEFAULTS }, lagSec: LAG, gapSec: GAP, ...body,
  };
  const name = opts.show ? `${source.id}__show` : opts.scenario === 'all' ? `${source.id}__${opts.lang}` : `${source.id}__${opts.lang}__${opts.scenario}`;
  const file = path.join(OUT_DIR, name + '.json');
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(result, null, 1) + '\n');

  console.log(`${source.id} ${opts.show ? 'show' : opts.lang}`);
  if (opts.show) printGates('show', result.show.gates);
  else for (const [kind, s] of Object.entries(result.scenarios)) printGates(kind, s.gates);
  console.log(`${result.status} -> ${file}`);
  if (result.status === 'FAIL') process.exit(1);
}

if (require.main === module) main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });

module.exports = { assemble, KNOWN_LIMITS };
