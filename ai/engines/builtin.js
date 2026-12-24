'use strict';
// Offline engine: sherpa-onnx streaming transducer, driven by a model descriptor (kind + config).
const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');

const { createGain } = require('../gain');
const { sentenceCase } = require('../text-case');

const KNOWN_KINDS = ['transducer', 'transducer-lang'];

// Endpoint rules in seconds: rule1 = trailing silence with no speech yet,
// rule2 = trailing silence after speech, rule3 = max utterance length.
// Tuned 2026-11-14 on the owner recording (175 words): WER 0.040, RTF 0.024,
// lag median 0.30 s / p90 0.96 s, 31 segments, longest 10.4 s.
const ENDPOINT = { rule1: 2.4, rule2: 1.0, rule3: 10 };

const LANG_TAG = /<[a-z]{2,3}(-[A-Za-z0-9]{2,8})?>/g;

function hebrewModel(dir) {
  return {
    id: 'he-zipformer2', version: 'dev', dir, kind: 'transducer',
    config: {
      featureDim: 80, modelType: 'zipformer2',
      encoder: 'encoder.int8.onnx', decoder: 'decoder.int8.onnx', joiner: 'joiner.int8.onnx', tokens: 'tokens.txt',
      endpoint: ENDPOINT,
    },
    textCase: 'as-is', language: 'he', languageValue: null,
  };
}

function modelFileNames(model) {
  const c = model.config;
  return [c.encoder, c.decoder, c.joiner, c.tokens];
}

function assertModelFiles(model) {
  for (const name of modelFileNames(model)) {
    let size = 0;
    try { size = fs.statSync(path.join(model.dir, name)).size; } catch (_) { /* missing */ }
    if (!size) throw new Error('Model files missing: ' + model.dir);
  }
}

function createBuiltinEngine({ sherpa, model, threads = 2, levelling = true }) {
  assertModelFiles(model);
  const c = model.config;
  const file = (n) => path.join(model.dir, n);
  const modelConfig = {
    transducer: { encoder: file(c.encoder), decoder: file(c.decoder), joiner: file(c.joiner) },
    tokens: file(c.tokens),
    numThreads: threads,
    provider: 'cpu',
    debug: 0,
  };
  if (c.modelType) modelConfig.modelType = c.modelType;
  const endpoint = c.endpoint || ENDPOINT;
  const recognizer = new sherpa.OnlineRecognizer({
    featConfig: { sampleRate: 16000, featureDim: c.featureDim },
    modelConfig,
    decodingMethod: 'greedy_search',
    enableEndpoint: 1,
    rule1MinTrailingSilence: endpoint.rule1,
    rule2MinTrailingSilence: endpoint.rule2,
    rule3MinUtteranceLength: endpoint.rule3,
  });
  const stream = recognizer.createStream();
  const multiLang = model.kind === 'transducer-lang';
  const applyLanguage = () => { if (multiLang) stream.setOption('language', model.languageValue); };
  applyLanguage();

  let gain = null;
  let gainRate = 0;

  function clean(text) {
    let t = String(text || '').replace(LANG_TAG, ' ').replace(/\s+/g, ' ').trim();
    if (model.textCase === 'sentence') t = sentenceCase(t, model.language);
    return t;
  }

  const engine = new EventEmitter();
  let fedSec = 0;          // seconds of audio pushed so far
  let segStart = 0;        // fedSec when the current phrase began
  let prevLastToken = null; // absolute time of the last token of the previous phrase
  let firstToken = null;   // absolute time of the first token of this phrase
  let lastToken = 0;
  let lastText = '';
  let closed = false;

  function pauseBefore() {
    if (prevLastToken === null || firstToken === null) return 0;
    return Math.max(0, firstToken - prevLastToken);
  }

  function readResult() {
    const r = recognizer.getResult(stream);
    const stamps = r.timestamps || [];
    if (stamps.length) {
      if (firstToken === null) firstToken = segStart + stamps[0];
      lastToken = segStart + stamps[stamps.length - 1];
    }
    return r;
  }

  function emitPartial(r) {
    if (r.text === lastText) return;
    lastText = r.text;
    const text = clean(r.text);
    if (!text) return;
    engine.emit('partial', { text, pauseBefore: pauseBefore(), lastTokenSec: lastToken });
  }

  function endPhrase(r) {
    const text = clean(r.text);
    if (text) {
      engine.emit('final', { text, pauseBefore: pauseBefore() });
      prevLastToken = lastToken;
    }
    recognizer.reset(stream);
    applyLanguage();
    segStart = fedSec;
    firstToken = null;
    lastText = '';
  }

  function guard(fn) {
    try { fn(); } catch (err) { engine.emit('error', err instanceof Error ? err : new Error(String(err))); }
  }

  engine.pushAudio = (samples, sampleRate) => guard(() => {
    if (closed) return;
    let fed = samples;
    if (levelling) {
      if (!gain || gainRate !== sampleRate) { gain = createGain({ sampleRate }); gainRate = sampleRate; }
      fed = gain.process(samples);
    }
    stream.acceptWaveform({ samples: fed, sampleRate });
    fedSec += samples.length / sampleRate;
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const r = readResult();
    emitPartial(r);
    if (recognizer.isEndpoint(stream)) endPhrase(r);
  });

  engine.finish = () => guard(() => {
    if (closed) return;
    stream.inputFinished();
    while (recognizer.isReady(stream)) recognizer.decode(stream);
    const r = readResult();
    emitPartial(r);
    endPhrase(r);
  });

  engine.close = () => { closed = true; };

  return engine;
}

module.exports = { createBuiltinEngine, ENDPOINT, KNOWN_KINDS, hebrewModel };
