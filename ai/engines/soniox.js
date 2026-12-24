'use strict';
// Online Hebrew engine: Soniox real-time speech-to-text over a WebSocket (docs.soniox.com).
// Runs in the utility process only. The API key travels in the handshake header and
// never appears in a message, event or log line.
const EventEmitter = require('events');

const MAX_BUFFER_SEC = 3;  // audio held while the socket is still connecting
const CHECK_MS = 250;      // ping, stall and keepalive check period
const END_TOKEN = '<end>';

// Float samples in [-1, 1] to little-endian signed 16-bit PCM; out-of-range values are clipped.
function floatToPcm16(samples) {
  const out = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    let x = samples[i];
    if (!(x === x)) x = 0; // NaN
    x = x > 1 ? 1 : x < -1 ? -1 : x;
    out.writeInt16LE(Math.round(x < 0 ? x * 32768 : x * 32767), i * 2);
  }
  return out;
}

function createSonioxEngine({
  WebSocket, apiKey, names = [], language = 'he',
  url = 'wss://stt-rt.soniox.com/transcribe-websocket',
  model = 'stt-rt-v6', stallMs = 5000, pingMs = 2000, keepaliveMs = 10000, now = Date.now,
}) {
  const engine = new EventEmitter();
  const terms = (Array.isArray(names) ? names : []).filter((n) => typeof n === 'string' && n.trim());
  let ws = null;
  let open = false;
  let closed = false;
  let failed = false;
  let sampleRate = 0;
  let queue = [];           // { buf, sec } held until the socket opens
  let queuedSec = 0;
  let timer = null;
  let lastAudioAt = 0;      // last pushAudio
  let lastSendAt = 0;       // last frame sent to the server
  let lastPingAt = 0;
  let lastPongAt = 0;       // last pong (or the connect, then the open, before the first)
  let stalledSent = false;
  // The phrase in progress
  let finalText = '';
  let tailText = '';
  let phraseStartMs = null;
  let prevEndMs = null;     // end of the last final token of the previous phrase
  let lastFinalEndMs = null;
  let lastPartial = '';

  const live = () => !closed && !failed;

  function redact(text) {
    let s = String(text == null ? '' : text);
    if (apiKey) s = s.split(apiKey).join('***');
    return s;
  }

  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function dropSocket() {
    const s = ws;
    ws = null;
    open = false;
    queue = [];
    queuedSec = 0;
    if (!s) return;
    try { s.terminate ? s.terminate() : s.close(); } catch (_) { /* ignore */ }
  }

  function fail(err) {
    if (!live()) return;
    failed = true;
    stopTimer();
    dropSocket();
    const e = new Error(redact(err && err.message ? err.message : err));
    engine.emit('error', e);
  }

  function sendFrame(data) {
    ws.send(data);
    lastSendAt = now();
  }

  function pauseBefore() {
    if (prevEndMs === null || phraseStartMs === null) return 0;
    return Math.max(0, (phraseStartMs - prevEndMs) / 1000);
  }

  function resetPhrase() {
    finalText = '';
    tailText = '';
    phraseStartMs = null;
    lastPartial = '';
  }

  function endPhrase() {
    const text = (finalText + tailText).trim();
    if (text) {
      engine.emit('final', { text, pauseBefore: pauseBefore() });
      if (lastFinalEndMs !== null) prevEndMs = lastFinalEndMs;
    }
    resetPhrase();
  }

  function onMessage(raw) {
    if (!live()) return;
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch (_) { return; }
    if (!msg || typeof msg !== 'object') return;
    if (msg.error_code) {
      fail(new Error((msg.error_type || 'error') + ': ' + (msg.error_message || msg.error_code)));
      return;
    }
    const tokens = Array.isArray(msg.tokens) ? msg.tokens : [];
    let newestEnd = null;
    let changed = false;
    tailText = '';
    for (const t of tokens) {
      if (!t || typeof t.text !== 'string') continue;
      if (t.is_final && t.text === END_TOKEN) {
        endPhrase();
        newestEnd = null;
        changed = false;
        continue;
      }
      if (t.text === '<fin>') continue;
      if (phraseStartMs === null && typeof t.start_ms === 'number') phraseStartMs = t.start_ms;
      if (typeof t.end_ms === 'number') newestEnd = t.end_ms;
      if (t.is_final) {
        finalText += t.text;
        if (typeof t.end_ms === 'number') lastFinalEndMs = t.end_ms;
      } else {
        tailText += t.text;
      }
      changed = true;
    }
    if (!changed) return;
    const text = (finalText + tailText).trim();
    if (!text || text === lastPartial) return;
    lastPartial = text;
    engine.emit('partial', {
      text,
      pauseBefore: pauseBefore(),
      lastTokenSec: newestEnd === null ? 0 : newestEnd / 1000,
    });
  }

  function onOpen() {
    if (!live() || !ws) return;
    open = true;
    lastPongAt = now();
    lastPingAt = 0; // first ping on the next check
    const cfg = {
      model,
      audio_format: 'pcm_s16le',
      sample_rate: sampleRate,
      num_channels: 1,
      language_hints: [language],
      enable_endpoint_detection: true,
    };
    if (terms.length) cfg.context = { terms };
    try {
      sendFrame(JSON.stringify(cfg));
      const held = queue;
      queue = [];
      queuedSec = 0;
      for (const q of held) sendFrame(q.buf);
    } catch (err) {
      fail(err);
    }
  }

  // Liveness is ping/pong (R16), not server messages: Soniox may say nothing during a pause.
  // Before the socket opens, the 5 s count runs from the connect, so a hung handshake stalls too.
  function check() {
    if (!live()) return;
    const t = now();
    if (!stalledSent && t - lastPongAt >= stallMs) {
      stalledSent = true;
      engine.emit('stalled');
      return;
    }
    if (open && t - lastPingAt >= pingMs) {
      lastPingAt = t;
      try { ws.ping(); } catch (err) { fail(err); return; }
    }
    if (open && t - lastAudioAt >= keepaliveMs && t - lastSendAt >= keepaliveMs) {
      try { sendFrame('{"type":"keepalive"}'); } catch (err) { fail(err); }
    }
  }

  function connect() {
    try {
      ws = new WebSocket(url, { headers: { Authorization: 'Bearer ' + apiKey } });
    } catch (err) {
      ws = null;
      fail(err);
      return;
    }
    const sock = ws;
    sock.on('open', () => { if (ws === sock) onOpen(); });
    sock.on('message', (data) => { if (ws === sock) onMessage(data); });
    sock.on('pong', () => { if (ws === sock) lastPongAt = now(); });
    sock.on('error', (err) => { if (ws === sock) fail(err); });
    sock.on('close', (code) => {
      if (ws === sock) fail(new Error('Soniox connection closed (code ' + code + ')'));
    });
    lastPongAt = now();
    timer = setInterval(check, CHECK_MS);
    if (timer.unref) timer.unref();
  }

  engine.pushAudio = (samples, rate) => {
    if (!live() || !samples || !samples.length) return;
    const t = now();
    if (!ws) {
      sampleRate = rate;
      connect();
      if (!live()) return;
    }
    lastAudioAt = t;
    const buf = floatToPcm16(samples);
    if (open) {
      try { sendFrame(buf); } catch (err) { fail(err); }
      return;
    }
    const sec = samples.length / rate;
    queue.push({ buf, sec });
    queuedSec += sec;
    while (queuedSec > MAX_BUFFER_SEC && queue.length > 1) queuedSec -= queue.shift().sec;
  };

  // The session drops the engine right after finish(), so the phrase in progress is emitted
  // here, synchronously; the empty frame then asks the server to finish what it still holds.
  engine.finish = () => {
    if (!live()) return;
    endPhrase();
    if (open) {
      try { sendFrame(''); } catch (_) { /* closing anyway */ }
    }
  };

  engine.close = () => {
    if (closed) return;
    closed = true;
    stopTimer();
    const s = ws;
    ws = null;
    open = false;
    queue = [];
    queuedSec = 0;
    if (s) { try { s.close(); } catch (_) { /* ignore */ } }
  };

  return engine;
}

module.exports = { createSonioxEngine, floatToPcm16 };
