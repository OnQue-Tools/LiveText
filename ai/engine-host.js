'use strict';
// Utility process entry. Wires an engine session to process.parentPort
// (control messages from main) and to the renderer's MessagePort (audio in, messages out).
const { createEngineSession } = require('./engine-session');

function makeBuiltin(cfg) {
  if (!cfg.offline) throw new Error('No offline model for this language');
  const { createBuiltinEngine } = require('./engines/builtin');
  return createBuiltinEngine({
    sherpa: require('sherpa-onnx-node'),
    model: cfg.offline,
  });
}

function makeSoniox(cfg) {
  let createSonioxEngine;
  let WebSocket;
  try {
    ({ createSonioxEngine } = require('./engines/soniox'));
    WebSocket = require('ws');
  } catch (_) {
    throw new Error('Soniox engine not available');
  }
  return createSonioxEngine({ WebSocket, apiKey: cfg.apiKey, names: cfg.names, language: cfg.language });
}

const parentPort = process.parentPort;

// Speed check: this process is forked just for it. Two threads, levelling on, as in a show.
function runSpeed(m) {
  try {
    const { measureSpeed } = require('./speed-check');
    const { readWav } = require('./wav');
    const { createBuiltinEngine } = require('./engines/builtin');
    const sherpa = require('sherpa-onnx-node');
    const { samples, sampleRate } = readWav(m.clip);
    const ratio = measureSpeed({
      makeEngine: () => createBuiltinEngine({ sherpa, model: m.model, threads: 2 }),
      samples, sampleRate,
    });
    parentPort.postMessage({ type: 'speed-result', ratio });
  } catch (err) {
    parentPort.postMessage({ type: 'speed-error', message: String(err && err.message || err) });
  }
}

if (parentPort) {
  let rendererPort = null;
  const session = createEngineSession({
    makeBuiltin,
    makeSoniox,
    send: (msg) => { if (rendererPort) rendererPort.postMessage(msg); },
    // After a fallback, main restarts a crashed host with the built-in engine, not Soniox again.
    onEngine: (engine) => parentPort.postMessage({ type: 'engine', engine }),
  });

  parentPort.on('message', (e) => {
    const m = e && e.data;
    if (!m || typeof m !== 'object') return;
    try {
      if (m.type === 'init') {
        rendererPort = e.ports && e.ports[0];
        if (!rendererPort) return;
        rendererPort.on('message', (pe) => {
          const a = pe && pe.data;
          if (a && a.type === 'audio') session.audio(a);
        });
        rendererPort.start();
      } else if (m.type === 'start') {
        session.start(m.config);
      } else if (m.type === 'stop') {
        session.stop();
      } else if (m.type === 'speed') {
        runSpeed(m);
      }
    } catch (_) { /* never crash the host */ }
  });
}
