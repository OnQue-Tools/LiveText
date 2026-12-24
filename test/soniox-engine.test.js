'use strict';
const test = require('node:test');
const assert = require('node:assert');
const WebSocket = require('ws');
const { createSonioxEngine, floatToPcm16 } = require('../ai/engines/soniox');

const KEY = 'snx_test_key_0123456789';

// A local server that records what the engine sends; tests reply through server.sock.
// autoPong: false makes a server that ignores pings (a dead link with the socket still open).
async function startServer({ autoPong = true } = {}) {
  const wss = new WebSocket.WebSocketServer({ port: 0, autoPong });
  await new Promise((r) => wss.once('listening', r));
  const state = { headers: null, frames: [], sock: null, got: [], pings: 0 };
  wss.on('connection', (sock, req) => {
    state.headers = req.headers;
    state.sock = sock;
    sock.on('ping', () => { state.pings++; });
    sock.on('message', (data, isBinary) => {
      const f = { binary: isBinary, data: isBinary ? Buffer.from(data) : data.toString() };
      state.frames.push(f);
      state.got.slice().forEach((fn) => fn());
    });
  });
  state.url = 'ws://127.0.0.1:' + wss.address().port;
  state.waitFor = (pred, ms = 3000) => new Promise((resolve, reject) => {
    const hit = () => state.frames.find(pred);
    if (hit()) return resolve(hit());
    const to = setTimeout(() => reject(new Error('timeout waiting for frame')), ms);
    const fn = () => {
      const f = hit();
      if (!f) return;
      clearTimeout(to);
      state.got.splice(state.got.indexOf(fn), 1);
      resolve(f);
    };
    state.got.push(fn);
  });
  state.stop = () => new Promise((r) => {
    wss.clients.forEach((c) => c.terminate());
    wss.close(() => r());
  });
  return state;
}

function tone(n = 1600) { return new Float32Array(n).fill(0.25); }
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function setup(over = {}, serverOpts = {}) {
  const server = await startServer(serverOpts);
  const engine = createSonioxEngine({ WebSocket, apiKey: KEY, url: server.url, ...over });
  const events = [];
  for (const n of ['partial', 'final', 'error', 'stalled']) engine.on(n, (m) => events.push([n, m]));
  const cleanup = async () => { engine.close(); await server.stop(); };
  // Connects and waits for the config frame, so the server can reply.
  const connect = async () => {
    engine.pushAudio(tone(), 16000);
    await server.waitFor((f) => !f.binary);
    await wait(20);
  };
  const reply = (obj) => server.sock.send(JSON.stringify(obj));
  const next = (name) => new Promise((resolve) => {
    const hit = events.find((e) => e[0] === name);
    if (hit) return resolve(hit[1]);
    engine.once(name, resolve);
  });
  return { server, engine, events, cleanup, connect, reply, next };
}

const tok = (text, start_ms, end_ms, is_final) => ({ text, start_ms, end_ms, is_final });

test('sends Authorization header and the exact config, with context.terms when names given', async () => {
  const t = await setup({ names: ['גיא', 'דנה'] });
  try {
    await t.connect();
    assert.strictEqual(t.server.headers.authorization, 'Bearer ' + KEY);
    const cfg = JSON.parse(t.server.frames.find((f) => !f.binary).data);
    assert.deepStrictEqual(cfg, {
      model: 'stt-rt-v6', audio_format: 'pcm_s16le', sample_rate: 16000, num_channels: 1,
      language_hints: ['he'], enable_endpoint_detection: true, context: { terms: ['גיא', 'דנה'] },
    });
  } finally { await t.cleanup(); }
});

test('omits context when no names', async () => {
  const t = await setup();
  try {
    await t.connect();
    const cfg = JSON.parse(t.server.frames.find((f) => !f.binary).data);
    assert.strictEqual('context' in cfg, false);
    assert.strictEqual(cfg.sample_rate, 16000);
  } finally { await t.cleanup(); }
});

test('audio arrives as binary PCM16 frames, buffered ones first and in order', async () => {
  const t = await setup();
  try {
    t.engine.pushAudio(new Float32Array([0.5, -0.5]), 16000); // buffered while connecting
    t.engine.pushAudio(new Float32Array(0), 16000);           // never an empty binary frame
    const first = await t.server.waitFor((f) => f.binary);
    assert.strictEqual(first.data.length, 4);
    assert.strictEqual(first.data.readInt16LE(0), 16384);
    assert.strictEqual(first.data.readInt16LE(2), -16384);
    await wait(20);
    t.engine.pushAudio(new Float32Array([1]), 16000);
    await t.server.waitFor((f) => f.binary && f !== first);
    assert.ok(t.server.frames.filter((f) => f.binary).every((f) => f.data.length > 0));
    assert.strictEqual(JSON.parse(t.server.frames[0].data).model, 'stt-rt-v6'); // config precedes audio
  } finally { await t.cleanup(); }
});

test('floatToPcm16 clips 1.5 to 32767 and -1.5 to -32768', () => {
  const b = floatToPcm16(new Float32Array([1.5, -1.5, 0, 1, -1, NaN]));
  assert.ok(Buffer.isBuffer(b));
  assert.deepStrictEqual([0, 2, 4, 6, 8, 10].map((o) => b.readInt16LE(o)), [32767, -32768, 0, 32767, -32768, 0]);
});

test('non-final tokens appear in partial and are replaced by later responses', async () => {
  const t = await setup();
  try {
    await t.connect();
    t.reply({ tokens: [tok('שלום', 100, 400, true), tok(' עול', 400, 600, false)] });
    await wait(50);
    t.reply({ tokens: [tok(' עולם', 400, 900, false)] });
    await wait(50);
    const partials = t.events.filter((e) => e[0] === 'partial').map((e) => e[1].text);
    assert.deepStrictEqual(partials, ['שלום עול', 'שלום עולם']);
    assert.strictEqual(t.events.find((e) => e[0] === 'partial')[1].lastTokenSec, 0.6);
  } finally { await t.cleanup(); }
});

test('<end> emits final with only final tokens, then a new phrase starts', async () => {
  const t = await setup();
  try {
    await t.connect();
    t.reply({ tokens: [tok('שלום', 0, 300, true), tok(' עולם', 300, 700, true), tok('<end>', 700, 700, true)] });
    await wait(50);
    t.reply({ tokens: [tok(' חדש', 900, 1100, false)] });
    await wait(50);
    const finals = t.events.filter((e) => e[0] === 'final');
    assert.strictEqual(finals.length, 1);
    assert.strictEqual(finals[0][1].text, 'שלום עולם');
    const last = t.events.filter((e) => e[0] === 'partial').pop()[1];
    assert.strictEqual(last.text, 'חדש');
  } finally { await t.cleanup(); }
});

test('pauseBefore from start_ms/end_ms', async () => {
  const t = await setup();
  try {
    await t.connect();
    t.reply({ tokens: [tok('א', 500, 1000, true), tok('<end>', 1000, 1000, true)] });
    await wait(50);
    t.reply({ tokens: [tok('ב', 3500, 4000, true), tok('<end>', 4000, 4000, true)] });
    await wait(50);
    const finals = t.events.filter((e) => e[0] === 'final').map((e) => e[1]);
    assert.deepStrictEqual(finals.map((f) => f.pauseBefore), [0, 2.5]);
  } finally { await t.cleanup(); }
});

test('error response → error event once; message excludes the api key', async () => {
  const t = await setup();
  try {
    await t.connect();
    t.reply({ error_code: 401, error_message: 'Invalid API key ' + KEY, error_type: 'authentication_error' });
    const err = await t.next('error');
    assert.ok(err instanceof Error);
    assert.ok(err.message.startsWith('authentication_error: '));
    assert.ok(!err.message.includes(KEY));
    t.server.sock.close(); // the close that follows must not raise a second error
    await wait(100);
    assert.strictEqual(t.events.filter((e) => e[0] === 'error').length, 1);
  } finally { await t.cleanup(); }
});

test('unexpected socket close and a refused connection each emit one error without the key', async () => {
  const t = await setup();
  try {
    await t.connect();
    t.server.sock.close();
    const err = await t.next('error');
    assert.ok(!err.message.includes(KEY));
  } finally { await t.cleanup(); }
  const dead = createSonioxEngine({ WebSocket, apiKey: KEY, url: 'ws://127.0.0.1:1' });
  const errs = [];
  dead.on('error', (e) => errs.push(e));
  dead.pushAudio(tone(), 16000);
  await wait(500);
  dead.close();
  assert.strictEqual(errs.length, 1);
  assert.ok(!errs[0].message.includes(KEY));
});

// R16: liveness is WebSocket ping/pong (ping every 2 s once open, stalled after 5 s with no
// pong), so a silent server during a long pause in speech is not a stall.
const stalls = (t) => t.events.filter((e) => e[0] === 'stalled').length;

test('no stall during a long silent stretch while pongs arrive', async () => {
  let clock = 1000;
  const t = await setup({ now: () => clock });
  try {
    await t.connect();
    for (let i = 0; i < 20; i++) { // 20 s: audio flows for 4 s, then silence, no server message
      clock += 1000;
      if (i < 4) t.engine.pushAudio(tone(), 16000);
      await wait(300);
    }
    assert.strictEqual(stalls(t), 0);
    assert.ok(t.server.pings >= 8, 'pings sent every 2 s, got ' + t.server.pings);
  } finally { await t.cleanup(); }
});

test('no pong for 5 s → stalled once', async () => {
  let clock = 1000;
  const t = await setup({ now: () => clock }, { autoPong: false });
  try {
    await t.connect();
    for (let i = 0; i < 4; i++) { clock += 1000; t.engine.pushAudio(tone(), 16000); await wait(300); }
    assert.strictEqual(stalls(t), 0); // 4 s
    assert.ok(t.server.pings >= 1);
    clock += 1500; // 5.5 s without a pong
    await wait(400);
    assert.strictEqual(stalls(t), 1);
    for (let i = 0; i < 4; i++) { clock += 1000; await wait(300); }
    assert.strictEqual(stalls(t), 1);
  } finally { await t.cleanup(); }
});

test('a handshake that never completes counts as a stall after 5 s', async () => {
  const net = require('net');
  const sockets = [];
  const srv = net.createServer((s) => sockets.push(s)); // accepts TCP, never answers the upgrade
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  let clock = 1000;
  const engine = createSonioxEngine({ WebSocket, apiKey: KEY, url: 'ws://127.0.0.1:' + srv.address().port, now: () => clock });
  const events = [];
  engine.on('stalled', () => events.push('stalled'));
  engine.on('error', (e) => events.push('error:' + e.message));
  try {
    engine.pushAudio(tone(), 16000);
    clock += 4000; await wait(400);
    assert.deepStrictEqual(events, []);
    clock += 1500; await wait(400);
    assert.deepStrictEqual(events, ['stalled']);
  } finally {
    engine.close();
    sockets.forEach((s) => s.destroy());
    await new Promise((r) => srv.close(r));
  }
});

test('close stops the pings', async () => {
  let clock = 1000;
  const t = await setup({ now: () => clock });
  try {
    await t.connect();
    clock += 2500; await wait(400);
    assert.ok(t.server.pings >= 1);
    t.engine.close();
    const before = t.server.pings;
    for (let i = 0; i < 4; i++) { clock += 2500; await wait(300); }
    assert.strictEqual(t.server.pings, before);
    assert.strictEqual(stalls(t), 0);
  } finally { await t.cleanup(); }
});

test('keepalive text frame after keepaliveMs without audio', async () => {
  let clock = 1000;
  const t = await setup({ now: () => clock });
  try {
    await t.connect();
    clock += 10500;
    const f = await t.server.waitFor((x) => !x.binary && x.data === '{"type":"keepalive"}');
    assert.ok(f);
  } finally { await t.cleanup(); }
});

test('finish emits the current phrase synchronously, then sends an empty text frame', async () => {
  const t = await setup();
  try {
    await t.connect();
    t.reply({ tokens: [tok('שלום', 100, 400, true), tok(' עול', 400, 600, false)] });
    await wait(50);
    t.events.length = 0;
    t.engine.finish();
    assert.deepStrictEqual(t.events.map((e) => e[0]), ['final']); // before finish() returns
    assert.strictEqual(t.events[0][1].text, 'שלום עול');
    const f = await t.server.waitFor((x) => !x.binary && x.data === '');
    assert.strictEqual(f.data, '');
    t.engine.finish(); // empty phrase: no second final
    assert.strictEqual(t.events.filter((e) => e[0] === 'final').length, 1);
  } finally { await t.cleanup(); }
});

test('close stops timers, emits nothing and does not report the close it caused', async () => {
  let clock = 1000;
  const t = await setup({ now: () => clock });
  try {
    await t.connect();
    t.engine.close();
    clock += 60000;
    await wait(500);
    assert.deepStrictEqual(t.events, []);
    t.engine.pushAudio(tone(), 16000); // ignored after close
    t.engine.finish();
    assert.deepStrictEqual(t.events, []);
  } finally { await t.cleanup(); }
});

test('language hint follows the chosen language', async () => {
  const t = await setup({ language: 'es' });
  try {
    await t.connect();
    const cfg = JSON.parse(t.server.frames.find((f) => !f.binary).data);
    assert.deepStrictEqual(cfg.language_hints, ['es']);
  } finally { await t.cleanup(); }
});
