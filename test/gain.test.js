'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createGain, DEFAULTS } = require('../ai/gain');

const SR = 16000;
const BLOCK = 1600;

function zeros(sec) { return new Float32Array(Math.round(sec * SR)); }
function concat(...parts) {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function peak(x) { let m = 0; for (const v of x) m = Math.max(m, Math.abs(v)); return m; }
function rms(x) { let s = 0; for (const v of x) s += v * v; return Math.sqrt(s / x.length); }
function maxDiff(a, b) { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; }

// Deterministic uniform white noise scaled to the requested RMS (mulberry32).
function noise(r, sec, seed) {
  let a = seed >>> 0;
  const n = Math.round(sec * SR);
  const out = new Float32Array(n);
  const amp = r * Math.sqrt(3);
  for (let i = 0; i < n; i++) {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const u = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    out[i] = (u * 2 - 1) * amp;
  }
  return out;
}
function tone(p, sec, hz = 220) {
  const n = Math.round(sec * SR);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = p * Math.sin(2 * Math.PI * hz * i / SR);
  return out;
}
// 300 ms of tone, then 100 ms of background noise, repeated; starts with the tone.
function bursts(p, sec) {
  const parts = [];
  let seed = 1;
  for (let t = 0; t < sec; t += 0.4) parts.push(tone(p, 0.3), noise(0.00005, 0.1, seed++));
  return concat(...parts).subarray(0, Math.round(sec * SR));
}
function run(gg, x) {
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i += BLOCK) out.set(gg.process(x.subarray(i, i + BLOCK)), i);
  return out;
}
const g = () => createGain({ sampleRate: SR });

test('raises quiet speech', () => { const y = run(createGain({ sampleRate: 16000 }), bursts(0.006, 4)); assert.ok(peak(y.subarray(-16000)) >= 0.15); });
test('leaves loud audio alone', () => { const x = bursts(0.6, 2); assert.ok(maxDiff(run(g(), x), x) < 1e-6); });
test('does not boost steady noise', () => { const x = concat(zeros(1), noise(0.001, 20, 1)); assert.ok(rms(run(g(), x).subarray(-16000 * 5)) <= 0.002); });
test('holds gain through a pause', () => {
  const gg = g(); run(gg, bursts(0.05, 3)); const held = gg.gain();
  const y = run(gg, noise(0.0005, 10, 2));
  assert.ok(rms(y) <= 0.0005 * held * 1.05);
});
test('a loud onset never clips', () => {
  const y = run(g(), concat(bursts(0.006, 3), tone(0.9, 0.5)));
  assert.ok(peak(y) <= 1);
  // the gain drops to 1 at once, so the first loud block is not amplified
  assert.ok(peak(y.subarray(3 * 16000, 3 * 16000 + 1600)) <= 0.9 + 1e-6);
});
test('gain is capped', () => { const gg = g(); run(gg, bursts(0.0005, 5)); assert.ok(gg.gain() <= DEFAULTS.maxGain); });
test('reset returns to unity', () => { const gg = g(); run(gg, bursts(0.006, 3)); gg.reset(); assert.strictEqual(gg.gain(), 1); });

test('output stays within [-1, 1] even for input beyond +-1', () => {
  const x = concat(bursts(0.006, 2), tone(3, 0.5), noise(2, 0.5, 5));
  const y = run(g(), x);
  assert.ok(peak(y) <= 1);
  assert.ok(y.every(Number.isFinite));
});
test('process does not mutate its input', () => {
  const x = bursts(0.006, 2);
  const copy = Float32Array.from(x);
  const gg = g();
  const y = run(gg, x);
  assert.strictEqual(maxDiff(x, copy), 0);
  assert.notStrictEqual(y, x);
  const one = tone(0.5, 0.1);
  assert.notStrictEqual(gg.process(one).buffer, one.buffer);
});
test('empty input returns an empty Float32Array', () => {
  const y = g().process(new Float32Array(0));
  assert.ok(y instanceof Float32Array);
  assert.strictEqual(y.length, 0);
});
test('handles chunks shorter than a block and other sample rates', () => {
  const gg = createGain({ sampleRate: 48000 });
  const x = new Float32Array(48000 * 2);
  for (let i = 0; i < x.length; i++) x[i] = (i % 4800 < 3600 ? 0.006 : 0.00005) * Math.sin(2 * Math.PI * 220 * i / 48000);
  let last;
  for (let i = 0; i < x.length; i += 333) last = gg.process(x.subarray(i, i + 333));
  assert.strictEqual(last.length, x.length - 333 * Math.floor((x.length - 1) / 333));
  assert.ok(gg.gain() >= 1 && gg.gain() <= DEFAULTS.maxGain);
  assert.strictEqual(gg.process(new Float32Array(1)).length, 1);
});

test('0.006-peak bursts are lifted to a peak of at least 0.08 within 2 s', () => {
  const gg = g();
  const out = run(gg, bursts(0.006, 2));
  assert.ok(peak(out.subarray(out.length - 4 * BLOCK)) >= 0.08);
});

test('a soft lead-in before speech is not amplified more than the attack rate allows', () => {
  const gg = g();
  const lead = concat(zeros(0.3), tone(0.012, 0.6));
  const out = run(gg, lead);
  const maxGainSeen = peak(out) / 0.012;
  assert.ok(maxGainSeen <= Math.pow(10, DEFAULTS.attackDbPerSec * 0.6 / 20) * 1.01);
});
