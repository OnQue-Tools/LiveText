'use strict';
// Engine session: owns the current engine, falls back from Soniox to the
// built-in engine, and drops stale audio. Pure and injectable; no I/O of its own.

const MAX_LAG_MS = 3000;

// onEngine(name) is told when a fallback switches the engine, so a crash restart can keep it.
function createEngineSession({ makeBuiltin, makeSoniox, send, onEngine = () => {}, now = Date.now }) {
  let engine = null;     // current engine, or null when idle
  let engineName = null; // 'builtin' | 'soniox'
  let cfg = null;
  let behind = false;
  let finishing = false; // errors raised while flushing must not trigger fallback

  // Text that reaches `send` must never contain the API key.
  function clean(text) {
    let s = String(text == null ? '' : text);
    if (cfg && cfg.apiKey) s = s.split(cfg.apiKey).join('***');
    return s;
  }

  function reasonOf(x, fallback) {
    if (x && typeof x === 'object') return clean(x.message || fallback);
    return clean(x || fallback);
  }

  function status(state, detail) {
    const msg = { type: 'status', state, engine: engineName };
    if (detail !== undefined) msg.detail = detail;
    send(msg);
  }

  function release(finish) {
    const e = engine;
    if (!e) return;
    // finish() flushes the last phrase synchronously, so the engine must still be current to forward it.
    if (finish) {
      finishing = true;
      try { e.finish(); } catch (_) { /* ignore */ } finally { finishing = false; }
    }
    engine = null;
    try { e.close(); } catch (_) { /* ignore */ }
  }

  // Handlers ignore events from any engine that is no longer current.
  function attach(e, name) {
    e.on('partial', (m) => { if (engine === e) send({ type: 'partial', text: m.text, pauseBefore: m.pauseBefore }); });
    e.on('final', (m) => { if (engine === e) send({ type: 'final', text: m.text, pauseBefore: m.pauseBefore }); });
    e.on('error', (err) => { if (engine === e && !finishing) onFailure(name, reasonOf(err, 'engine error')); });
    if (name === 'soniox') {
      e.on('stalled', (info) => { if (engine === e && !finishing) onFailure(name, reasonOf(info, 'stalled')); });
    }
  }

  function build(name) {
    const e = (name === 'soniox' ? makeSoniox : makeBuiltin)(cfg);
    engine = e;
    engineName = name;
    attach(e, name);
  }

  function onFailure(name, reason) {
    release(false);
    if (name === 'soniox') {
      engineName = 'builtin';
      try {
        build('builtin');
      } catch (err) {
        status('error', 'Online engine lost: ' + reason + '. ' + reasonOf(err, 'engine error'));
        return;
      }
      try { onEngine('builtin'); } catch (_) { /* the report is best effort */ }
      status('fallback', reason);
    } else {
      status('error', reason);
    }
  }

  function start(config) {
    release(true);
    cfg = config || {};
    behind = false;
    engineName = cfg.engine === 'soniox' ? 'soniox' : 'builtin';
    status('starting');
    try {
      build(engineName);
    } catch (err) {
      engine = null;
      status('error', reasonOf(err, 'engine failed to start'));
      return;
    }
    status('listening');
  }

  function stop() {
    if (!engine) return;
    release(true);
    status('stopped');
  }

  function audio(msg) {
    if (!engine || !msg) return;
    if (now() - msg.capturedAt > MAX_LAG_MS) {
      if (!behind) { behind = true; status('behind'); }
      return;
    }
    if (behind) { behind = false; status('listening'); }
    try {
      engine.pushAudio(msg.samples, msg.sampleRate);
    } catch (err) {
      onFailure(engineName, reasonOf(err, 'engine error'));
    }
  }

  return { start, stop, audio };
}

module.exports = { createEngineSession };
