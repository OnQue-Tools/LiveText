'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { wordErrorRate } = require('../scripts/lib/wer');
const os = require('os');
const { readWav } = require('../ai/wav');
const { createBuiltinEngine, hebrewModel, KNOWN_KINDS } = require('../ai/engines/builtin');

const ROOT = path.join(__dirname, '..');
const MODEL_DIR = path.join(ROOT, 'models', 'he-zipformer2');
const haveModel = fs.existsSync(path.join(MODEL_DIR, 'encoder.int8.onnx'));
const skip = haveModel ? false : 'model not fetched (run npm run fetch-model)';

function runFile(wavPath, dir, maxSec) {
  const sherpa = require('sherpa-onnx-node');
  const engine = createBuiltinEngine({ sherpa, model: hebrewModel(dir || MODEL_DIR) });
  const events = [];
  engine.on('partial', (e) => events.push({ type: 'partial', ...e }));
  engine.on('final', (e) => events.push({ type: 'final', ...e }));
  engine.on('error', (e) => { throw e; });
  const { samples, sampleRate } = readWav(wavPath);
  const chunk = Math.round(sampleRate / 10);
  for (let pos = 0; pos < samples.length; pos += chunk) engine.pushAudio(samples.subarray(pos, pos + chunk), sampleRate);
  engine.finish();
  engine.close();
  const finals = events.filter((e) => e.type === 'final');
  return { events, finals, text: finals.map((f) => f.text).join(' ') };
}

const reference = fs.readFileSync(path.join(ROOT, 'test-assets', 'show-reference.txt'), 'utf8');
let cached16;
const run16 = () => (cached16 = cached16 || runFile(path.join(ROOT, 'test-assets', 'show-16k.wav')));

function tmpModel(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lt-fake-model-'));
  for (const f of files) fs.writeFileSync(path.join(dir, f), 'x');
  return dir;
}
function model(over = {}, languageValue = null) {
  const dir = tmpModel(['e.onnx', 'd.onnx', 'j.onnx', 't.txt']);
  return {
    id: 'nemo', version: '1', dir, kind: languageValue ? 'transducer-lang' : 'transducer',
    config: { featureDim: 128, encoder: 'e.onnx', decoder: 'd.onnx', joiner: 'j.onnx', tokens: 't.txt',
      endpoint: { rule1: 2.4, rule2: 1.0, rule3: 10 }, ...over },
    textCase: 'as-is', language: 'es', languageValue,
  };
}
function fake(log) {
  log.fed = []; log.resets = 0; log.nextText = ''; log.endpoint = false;
  return {
    OnlineRecognizer: class {
      constructor(cfg) { log.cfg = cfg; }
      createStream() {
        log.stream = { opts: [], acceptWaveform: ({ samples }) => log.fed.push(samples), setOption: (k, v) => log.stream.opts.push([k, v]), inputFinished() {} };
        return log.stream;
      }
      isReady() { return false; }
      decode() {}
      getResult() { return { text: log.nextText, timestamps: [] }; }
      isEndpoint() { return log.endpoint; }
      reset() { log.resets++; }
    },
  };
}
function collect(e) {
  const out = { partial: [], final: [] };
  e.on('partial', (x) => out.partial.push(x)); e.on('final', (x) => out.final.push(x));
  e.on('error', (x) => { throw x; });
  return out;
}

test('KNOWN_KINDS lists both kinds', () => {
  assert.deepStrictEqual(KNOWN_KINDS, ['transducer', 'transducer-lang']);
});

test('builds the recognizer from the model config', () => {
  const log = {};
  createBuiltinEngine({ sherpa: fake(log), model: model({ endpoint: { rule1: 2.4, rule2: 1.0, rule3: 30 } }) });
  assert.strictEqual(log.cfg.featConfig.featureDim, 128);
  assert.ok(!('modelType' in log.cfg.modelConfig));
  assert.strictEqual(log.cfg.rule3MinUtteranceLength, 30);
});

test('sets modelType only when the config has one', () => {
  const log = {};
  createBuiltinEngine({ sherpa: fake(log), model: model({ modelType: 'zipformer2' }) });
  assert.strictEqual(log.cfg.modelConfig.modelType, 'zipformer2');
});

test('sets the language on create and after reset', () => {
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model({}, 'es-US') });
  log.nextText = 'hola'; log.endpoint = true; e.pushAudio(new Float32Array(1600), 16000);
  assert.deepStrictEqual(log.stream.opts, [['language', 'es-US'], ['language', 'es-US']]);
});

test('does not set a language on plain transducers', () => {
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model() });
  log.nextText = 'hola'; log.endpoint = true; e.pushAudio(new Float32Array(1600), 16000);
  assert.deepStrictEqual(log.stream.opts, []);
});

test('strips language tags', () => {
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model() });
  const out = collect(e);
  log.nextText = '<es-US> Hola mundo'; e.pushAudio(new Float32Array(1600), 16000);
  assert.strictEqual(out.partial[0].text, 'Hola mundo');
  log.endpoint = true; e.pushAudio(new Float32Array(1600), 16000);
  assert.strictEqual(out.final[0].text, 'Hola mundo');
});

test('collapses whitespace and keeps the letter s', () => {
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model() });
  const out = collect(e);
  log.nextText = '<es-US> Hola  mundos es'; e.pushAudio(new Float32Array(1600), 16000);
  assert.strictEqual(out.partial[0].text, 'Hola mundos es');
});

test('text empty after the tag strip emits nothing and the language is re-applied after reset', () => {
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model({}, 'es-US') });
  const out = collect(e);
  log.nextText = '<es-US>'; log.endpoint = true; e.pushAudio(new Float32Array(1600), 16000);
  assert.strictEqual(out.partial.length, 0);
  assert.strictEqual(out.final.length, 0);
  assert.strictEqual(log.resets, 1);
  assert.deepStrictEqual(log.stream.opts, [['language', 'es-US'], ['language', 'es-US']]);
});

test('sentence case when the model asks for it', () => {
  const log = {};
  const m = { ...model(), textCase: 'sentence', language: 'fr' };
  const e = createBuiltinEngine({ sherpa: fake(log), model: m });
  const out = collect(e);
  log.nextText = 'BONJOUR LE MONDE'; e.pushAudio(new Float32Array(1600), 16000);
  assert.strictEqual(out.partial[0].text, 'Bonjour le monde');
});

test('levels quiet audio before the model', () => {
  const burst = () => { const a = new Float32Array(1600); for (let i = 0; i < a.length; i++) a[i] = 0.006 * Math.sin(i * 0.3); return a; };
  const peak = (a) => a.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model() });
  for (let i = 0; i < 30; i++) e.pushAudio(i % 2 ? new Float32Array(1600).fill(0.0003) : burst(), 16000);
  e.pushAudio(burst(), 16000);
  assert.ok(peak(log.fed[log.fed.length - 1]) > 0.1);
  const log2 = {};
  const e2 = createBuiltinEngine({ sherpa: fake(log2), model: model(), levelling: false });
  const pushed = burst();
  e2.pushAudio(pushed, 16000);
  assert.strictEqual(log2.fed[0], pushed);
});

test('recreates the gain when the sample rate changes', () => {
  const log = {};
  const e = createBuiltinEngine({ sherpa: fake(log), model: model() });
  e.pushAudio(new Float32Array(1600).fill(0.01), 16000);
  assert.doesNotThrow(() => e.pushAudio(new Float32Array(4800).fill(0.01), 48000));
  assert.strictEqual(log.fed.length, 2);
});

test('rejects a model with missing files', () => {
  assert.throws(() => createBuiltinEngine({ sherpa: {}, model: hebrewModel('/no/such') }), /Model files missing/);
  const m = model(); fs.writeFileSync(path.join(m.dir, 'j.onnx'), '');
  assert.throws(() => createBuiltinEngine({ sherpa: {}, model: m }), /Model files missing/);
});

test('loads from a folder with Hebrew letters in its path', { skip }, () => {
  const dir = path.join(os.tmpdir(), 'מודל-é-' + process.pid);
  fs.cpSync(MODEL_DIR, dir, { recursive: true });
  try {
    const r = runFile(path.join(ROOT, 'test-assets', 'show-16k.wav'), dir, 20);
    assert.ok(r.text.trim().length > 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('16 kHz recording: WER <= 0.05', { skip }, () => {
  assert.ok(wordErrorRate(reference, run16().text).wer <= 0.05);
});

test('48 kHz stereo-downmixed recording: WER <= 0.06', { skip }, () => {
  const r = runFile(path.join(ROOT, 'test-assets', 'show-48k.wav'));
  assert.ok(wordErrorRate(reference, r.text).wer <= 0.06);
});

test('first final has pauseBefore 0 and none are negative', { skip }, () => {
  const { finals } = run16();
  assert.ok(finals.length > 0);
  assert.strictEqual(finals[0].pauseBefore, 0);
  for (const f of finals) assert.ok(f.pauseBefore >= 0);
});

test('partial lastTokenSec never decreases within a phrase', { skip }, () => {
  let last = -Infinity;
  for (const e of run16().events) {
    if (e.type === 'final') { last = -Infinity; continue; }
    assert.ok(e.lastTokenSec >= last, 'lastTokenSec went backwards');
    last = e.lastTokenSec;
  }
});

test('final texts are non-empty strings', { skip }, () => {
  for (const f of run16().finals) {
    assert.strictEqual(typeof f.text, 'string');
    assert.ok(f.text.trim().length > 0);
  }
});
