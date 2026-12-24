'use strict';
// Regression harness: streams a WAV through the built-in engine like a live feed
// and reports accuracy (WER), speed (RTF) and caption delay.
// Usage: node scripts/eval-recording.js <wav> <reference.txt> [--rule2 <s>] [--rule3 <s>] [--threads <n>] [--no-levelling]
const fs = require('fs');
const path = require('path');
const sherpa = require('sherpa-onnx-node');
const { createBuiltinEngine, hebrewModel } = require('../ai/engines/builtin');
const { readWav } = require('../ai/wav');
const { wordErrorRate } = require('./lib/wer');

const THRESHOLDS = { wer: 0.05, rtf: 0.2, lagMedian: 1.0, lagP90: 1.5 };
const ROOT = path.join(__dirname, '..');

const FLAGS = new Set(['no-levelling']);
function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) {
      const k = argv[i].slice(2);
      opt[k] = FLAGS.has(k) ? true : argv[++i];
    } else pos.push(argv[i]);
  }
  return { pos, opt };
}

function percentile(sorted, p) {
  return sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] : 0;
}

function main() {
  const { pos, opt } = parseArgs(process.argv.slice(2));
  if (pos.length < 2) {
    console.error('Usage: node scripts/eval-recording.js <wav> <reference.txt> [--rule2 <s>] [--rule3 <s>] [--threads <n>] [--no-levelling]');
    process.exit(2);
  }
  const reference = fs.readFileSync(pos[1], 'utf8');
  const model = hebrewModel(path.join(ROOT, 'models', 'he-zipformer2'));
  model.config.endpoint = {
    ...model.config.endpoint,
    ...(opt.rule2 !== undefined ? { rule2: Number(opt.rule2) } : {}),
    ...(opt.rule3 !== undefined ? { rule3: Number(opt.rule3) } : {}),
  };
  const engine = createBuiltinEngine({
    sherpa,
    model,
    threads: opt.threads !== undefined ? Number(opt.threads) : 2,
    levelling: !opt['no-levelling'],
  });

  const { samples, sampleRate } = readWav(pos[0]);
  const audioSec = samples.length / sampleRate;
  const chunk = Math.round(sampleRate / 10);
  const finals = [];
  const lags = [];
  let fedSec = 0, segFrom = 0, phraseLast = -Infinity;

  engine.on('error', (err) => { console.error(err); process.exit(1); });
  engine.on('partial', (e) => {
    if (e.lastTokenSec > phraseLast) lags.push(fedSec - e.lastTokenSec);
    phraseLast = e.lastTokenSec;
  });
  engine.on('final', (e) => {
    finals.push({ fromSec: +segFrom.toFixed(2), toSec: +fedSec.toFixed(2), text: e.text.trim() });
    segFrom = fedSec;
    phraseLast = -Infinity;
  });

  const t0 = process.hrtime.bigint();
  for (let p = 0; p < samples.length; p += chunk) {
    const part = samples.subarray(p, p + chunk);
    fedSec += part.length / sampleRate;
    engine.pushAudio(part, sampleRate);
  }
  engine.finish();
  const cpuSec = Number(process.hrtime.bigint() - t0) / 1e9;
  engine.close();

  const w = wordErrorRate(reference, finals.map((f) => f.text).join(' '));
  lags.sort((a, b) => a - b);
  const result = {
    wer: +w.wer.toFixed(4),
    errors: w.errors,
    words: w.words,
    rtf: +(cpuSec / audioSec).toFixed(3),
    lagMedian: +percentile(lags, 0.5).toFixed(2),
    lagP90: +percentile(lags, 0.9).toFixed(2),
    segments: finals.length,
    maxSegmentSec: +Math.max(0, ...finals.map((f) => f.toSec - f.fromSec)).toFixed(2),
    finals,
  };
  console.log(JSON.stringify(result, null, 2));

  const broken = Object.keys(THRESHOLDS).filter((k) => result[k] > THRESHOLDS[k]);
  if (broken.length) {
    console.error('Threshold broken: ' + broken.map((k) => k + ' ' + result[k] + ' > ' + THRESHOLDS[k]).join(', '));
    process.exit(1);
  }
}

main();
