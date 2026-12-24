'use strict';
const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('events');
const { createEngineSession } = require('../ai/engine-session');
const { createBuiltinEngine, hebrewModel } = require('../ai/engines/builtin');

function fakeEngine() {
  const e = new EventEmitter();
  e.pushed = [];
  e.calls = [];
  e.pushAudio = (s, r) => e.pushed.push([s, r]);
  e.finish = () => e.calls.push('finish');
  e.close = () => e.calls.push('close');
  return e;
}

function setup(over = {}) {
  const sent = [];
  const switched = [];
  const engines = { builtin: [], soniox: [] };
  const t = 100000;
  const session = createEngineSession({
    makeBuiltin: over.makeBuiltin || (() => { const e = fakeEngine(); engines.builtin.push(e); return e; }),
    makeSoniox: over.makeSoniox || (() => { const e = fakeEngine(); engines.soniox.push(e); return e; }),
    send: (m) => sent.push(m),
    onEngine: (name) => switched.push(name),
    now: () => t,
  });
  return { session, sent, switched, engines, clock: () => t };
}
const cfg = (o = {}) => ({ engine: 'builtin', modelDir: '/m', workDir: '/w', names: [], ...o });
const states = (sent) => sent.filter((m) => m.type === 'status').map((m) => m.state);
const chunk = (capturedAt) => ({ samples: new Float32Array(4), sampleRate: 48000, capturedAt });

test('start builtin sends starting then listening', () => {
  const { session, sent } = setup();
  session.start(cfg());
  assert.deepStrictEqual(sent, [
    { type: 'status', state: 'starting', engine: 'builtin' },
    { type: 'status', state: 'listening', engine: 'builtin' },
  ]);
});

test('missing model: factory throws -> status error with message, no throw', () => {
  const { session, sent } = setup({
    makeBuiltin: (c) => createBuiltinEngine({ sherpa: {}, model: hebrewModel(c.modelDir) }),
  });
  assert.doesNotThrow(() => session.start(cfg({ modelDir: '/nonexistent' })));
  const err = sent.find((m) => m.state === 'error');
  assert.ok(err);
  assert.match(err.detail, /Model files missing: \/nonexistent/);
  assert.deepStrictEqual(states(sent), ['starting', 'error']);
});

test('soniox error -> fallback to builtin, audio continues to builtin', () => {
  const { session, sent, engines, clock } = setup();
  session.start(cfg({ engine: 'soniox', apiKey: 'KEY-1' }));
  engines.soniox[0].emit('error', new Error('socket closed'));
  assert.deepStrictEqual(engines.soniox[0].calls, ['close']);
  assert.strictEqual(engines.builtin.length, 1);
  assert.deepStrictEqual(sent[sent.length - 1], { type: 'status', state: 'fallback', engine: 'builtin', detail: 'socket closed' });
  session.audio(chunk(clock()));
  assert.strictEqual(engines.builtin[0].pushed.length, 1);
  assert.strictEqual(engines.soniox[0].pushed.length, 0);
  // never switches back, and a late event from the closed engine is ignored
  engines.soniox[0].emit('error', new Error('late'));
  assert.strictEqual(engines.builtin.length, 1);
});

test('soniox stalled -> fallback', () => {
  const { session, sent, engines } = setup();
  session.start(cfg({ engine: 'soniox' }));
  engines.soniox[0].emit('stalled');
  assert.strictEqual(engines.builtin.length, 1);
  const last = sent[sent.length - 1];
  assert.strictEqual(last.state, 'fallback');
  assert.strictEqual(last.engine, 'builtin');
  assert.ok(last.detail);
});

test('a fallback reports the built-in engine through onEngine, once', () => {
  const { session, switched, engines } = setup();
  session.start(cfg({ engine: 'soniox' }));
  assert.deepStrictEqual(switched, []); // starting the chosen engine is not a switch
  engines.soniox[0].emit('stalled');
  assert.deepStrictEqual(switched, ['builtin']);
  engines.soniox[0].emit('error', new Error('late')); // the closed engine is ignored
  assert.deepStrictEqual(switched, ['builtin']);
});

test('no onEngine report when the built-in engine cannot be built on fallback, or the built-in engine fails', () => {
  const a = setup({ makeBuiltin: () => { throw new Error('no model'); } });
  a.session.start(cfg({ engine: 'soniox' }));
  a.engines.soniox[0].emit('error', new Error('socket closed'));
  assert.deepStrictEqual(a.switched, []);
  assert.strictEqual(a.sent[a.sent.length - 1].state, 'error');
  const b = setup();
  b.session.start(cfg());
  b.engines.builtin[0].emit('error', new Error('boom'));
  assert.deepStrictEqual(b.switched, []);
});

test('stale chunk (capturedAt 3001 ms old) is dropped and behind sent once for 5 stale chunks', () => {
  const { session, sent, engines, clock } = setup();
  session.start(cfg());
  for (let i = 0; i < 5; i++) session.audio(chunk(clock() - 3001));
  assert.strictEqual(engines.builtin[0].pushed.length, 0);
  assert.strictEqual(sent.filter((m) => m.state === 'behind').length, 1);
  session.audio(chunk(clock() - 3000));
  assert.strictEqual(engines.builtin[0].pushed.length, 1);
});

test('fresh chunk after stale run sends listening', () => {
  const { session, sent, engines, clock } = setup();
  session.start(cfg());
  session.audio(chunk(clock() - 5000));
  session.audio(chunk(clock()));
  assert.deepStrictEqual(states(sent), ['starting', 'listening', 'behind', 'listening']);
  assert.strictEqual(engines.builtin[0].pushed.length, 1);
  session.audio(chunk(clock()));
  assert.strictEqual(states(sent).length, 4);
});

test('partial/final events are forwarded as { type, text, pauseBefore }', () => {
  const { session, sent, engines } = setup();
  session.start(cfg());
  engines.builtin[0].emit('partial', { text: 'abc', pauseBefore: 0.5, lastTokenSec: 1 });
  engines.builtin[0].emit('final', { text: 'abcd', pauseBefore: 2.1 });
  assert.deepStrictEqual(sent.slice(-2), [
    { type: 'partial', text: 'abc', pauseBefore: 0.5 },
    { type: 'final', text: 'abcd', pauseBefore: 2.1 },
  ]);
});

test('stop finishes and closes the engine', () => {
  const { session, sent, engines } = setup();
  session.start(cfg());
  session.stop();
  assert.deepStrictEqual(engines.builtin[0].calls, ['finish', 'close']);
  assert.strictEqual(sent[sent.length - 1].state, 'stopped');
});

test('builtin error -> status error, engine closed, later audio ignored', () => {
  const { session, sent, engines, clock } = setup();
  session.start(cfg());
  engines.builtin[0].emit('error', new Error('boom'));
  assert.deepStrictEqual(sent[sent.length - 1], { type: 'status', state: 'error', engine: 'builtin', detail: 'boom' });
  assert.deepStrictEqual(engines.builtin[0].calls, ['close']);
  session.audio(chunk(clock()));
  assert.strictEqual(engines.builtin[0].pushed.length, 0);
});

test('second start stops the current engine first without sending stopped', () => {
  const { session, sent, engines } = setup();
  session.start(cfg());
  session.start(cfg());
  assert.deepStrictEqual(engines.builtin[0].calls, ['finish', 'close']);
  assert.strictEqual(engines.builtin.length, 2);
  assert.ok(!states(sent).includes('stopped'));
});

test('api key never appears in sent messages', () => {
  const key = 'sk-secret-123';
  const { session, sent, engines } = setup();
  session.start(cfg({ engine: 'soniox', apiKey: key }));
  engines.soniox[0].emit('error', new Error('auth failed for ' + key));
  const s2 = setup({ makeSoniox: () => { throw new Error('bad key ' + key); } });
  s2.session.start(cfg({ engine: 'soniox', apiKey: key }));
  for (const m of [...sent, ...s2.sent]) assert.ok(!JSON.stringify(m).includes(key));
  assert.strictEqual(sent[sent.length - 1].detail, 'auth failed for ***');
  assert.strictEqual(s2.sent[s2.sent.length - 1].detail, 'bad key ***');
});

test('stop and audio before start are harmless', () => {
  const { session, sent } = setup();
  session.audio(chunk(0));
  session.stop();
  assert.deepStrictEqual(sent, []);
});

test('stop forwards the final flushed by finish() before stopped', () => {
  const { session, sent, engines } = setup();
  session.start(cfg());
  engines.builtin[0].finish = () => engines.builtin[0].emit('final', { text: 'tail', pauseBefore: 0 });
  session.stop();
  assert.deepStrictEqual(sent.slice(-2), [
    { type: 'final', text: 'tail', pauseBefore: 0 },
    { type: 'status', state: 'stopped', engine: 'builtin' },
  ]);
});

test('second start forwards the final flushed by the old engine before the new starting', () => {
  const { session, sent, engines } = setup();
  session.start(cfg());
  engines.builtin[0].finish = () => engines.builtin[0].emit('final', { text: 'tail', pauseBefore: 0 });
  const before = sent.length;
  session.start(cfg());
  assert.deepStrictEqual(sent.slice(before, before + 2), [
    { type: 'final', text: 'tail', pauseBefore: 0 },
    { type: 'status', state: 'starting', engine: 'builtin' },
  ]);
});

test('soniox failure without an offline model stops with both reasons', () => {
  const { session, sent, engines } = setup({
    makeBuiltin: () => { throw new Error('No offline model for this language'); },
  });
  session.start(cfg({ engine: 'soniox', apiKey: 'K' }));
  engines.soniox[0].emit('error', new Error('socket closed'));
  const last = sent[sent.length - 1];
  assert.strictEqual(last.state, 'error');
  assert.match(last.detail, /^Online engine lost: socket closed\. No offline model for this language$/);
});
