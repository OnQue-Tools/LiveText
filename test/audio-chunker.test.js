'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createChunker } = require('../ai/audio-chunker');

function block(n, fill) {
  return new Float32Array(n).fill(fill);
}

test('mono 48 kHz → 4800-sample chunks', () => {
  const c = createChunker({ sampleRate: 48000 });
  const out = c.push([block(4800, 0.5)]);
  assert.equal(out.length, 1);
  assert.equal(out[0].samples.length, 4800);
  assert.ok(out[0].samples instanceof Float32Array);
});

test('8 channels at 44.1 kHz → mono 4410-sample chunks, value = channel average', () => {
  const c = createChunker({ sampleRate: 44100 });
  const chans = [];
  for (let i = 0; i < 8; i++) chans.push(block(4410, i)); // average = 3.5
  const out = c.push(chans);
  assert.equal(out.length, 1);
  assert.equal(out[0].samples.length, 4410);
  assert.ok(Math.abs(out[0].samples[0] - 3.5) < 1e-6);
  assert.ok(Math.abs(out[0].samples[4409] - 3.5) < 1e-6);
});

test('96 kHz → 9600-sample chunks', () => {
  const c = createChunker({ sampleRate: 96000 });
  const out = c.push([block(9600, 0.1)]);
  assert.equal(out.length, 1);
  assert.equal(out[0].samples.length, 9600);
});

test('partial input is buffered until a full chunk', () => {
  const c = createChunker({ sampleRate: 48000 });
  let total = 0;
  let emitted = 0;
  for (let i = 0; i < 37; i++) {
    const out = c.push([block(128, 0.2)]);
    total += 128;
    emitted += out.length;
    assert.equal(emitted, Math.floor(total / 4800), 'after ' + total + ' frames');
  }
  assert.equal(emitted, 0); // 4736 < 4800
  assert.equal(c.push([block(128, 0.2)]).length, 1); // 4864 >= 4800
});

test('a large push yields several chunks and keeps the remainder', () => {
  const c = createChunker({ sampleRate: 48000 });
  assert.equal(c.push([block(4800 * 2 + 100, 0.3)]).length, 2);
  assert.equal(c.push([block(4700, 0.3)]).length, 1);
});

test('peak is max abs', () => {
  const c = createChunker({ sampleRate: 48000, chunkMs: 10 }); // 480 samples
  const a = block(480, 0.1);
  a[7] = -0.8;
  a[9] = 0.4;
  const out = c.push([a]);
  assert.equal(out.length, 1);
  assert.ok(Math.abs(out[0].peak - 0.8) < 1e-6);
});

test('empty channel list does nothing', () => {
  const c = createChunker({ sampleRate: 48000 });
  assert.deepEqual(c.push([]), []);
});
