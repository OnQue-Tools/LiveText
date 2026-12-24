'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readWav } = require('../ai/wav');

function writeWav(file, { tag, bits, channels, rate, frames }) {
  const bytes = bits / 8;
  const data = Buffer.alloc(frames.length * channels * bytes);
  frames.forEach((fr, i) => fr.forEach((v, c) => {
    const o = (i * channels + c) * bytes;
    if (tag === 3) data.writeFloatLE(v, o); else data.writeInt16LE(Math.round(v * 32768), o);
  }));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'ascii'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8, 'ascii');
  h.write('fmt ', 12, 'ascii'); h.writeUInt32LE(16, 16); h.writeUInt16LE(tag, 20); h.writeUInt16LE(channels, 22);
  h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * channels * bytes, 28); h.writeUInt16LE(channels * bytes, 32);
  h.writeUInt16LE(bits, 34); h.write('data', 36, 'ascii'); h.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([h, data]));
}

test('32-bit float stereo WAV reads back as the mono average', () => {
  const f = path.join(os.tmpdir(), 'lt-wav-f32-' + process.pid + '.wav');
  writeWav(f, { tag: 3, bits: 32, channels: 2, rate: 48000, frames: [[0.5, 0.25], [-0.5, 0.5], [0, 1]] });
  const { samples, sampleRate } = readWav(f);
  fs.unlinkSync(f);
  assert.strictEqual(sampleRate, 48000);
  assert.deepStrictEqual(Array.from(samples), [0.375, 0, 0.5]);
});

test('16-bit PCM mono still reads', () => {
  const f = path.join(os.tmpdir(), 'lt-wav-i16-' + process.pid + '.wav');
  writeWav(f, { tag: 1, bits: 16, channels: 1, rate: 16000, frames: [[0.5], [-0.25]] });
  const { samples } = readWav(f);
  fs.unlinkSync(f);
  assert.deepStrictEqual(Array.from(samples), [0.5, -0.25]);
});
