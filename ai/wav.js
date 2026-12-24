'use strict';
const fs = require('fs');

// Reads 16-bit PCM or 32-bit float WAV; multi-channel audio is averaged down to mono.
function readWav(file) {
  const b = fs.readFileSync(file);
  let off = 12, fmt = null, data = null;
  while (off + 8 <= b.length) {
    const id = b.toString('ascii', off, off + 4);
    const size = b.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = {
        tag: b.readUInt16LE(off + 8),
        channels: b.readUInt16LE(off + 10),
        sampleRate: b.readUInt32LE(off + 12),
        bits: b.readUInt16LE(off + 22),
      };
    } else if (id === 'data') {
      data = b.subarray(off + 8, Math.min(off + 8 + size, b.length));
    }
    off += 8 + size + (size % 2);
  }
  const isPcm16 = fmt && fmt.bits === 16 && (fmt.tag === 1 || fmt.tag === 0xFFFE);
  const isFloat32 = fmt && fmt.bits === 32 && (fmt.tag === 3 || fmt.tag === 0xFFFE);
  if (!fmt || !data || !(isPcm16 || isFloat32)) throw new Error('Unsupported WAV (need 16-bit PCM or 32-bit float): ' + file);
  const ch = fmt.channels;
  const bytes = fmt.bits / 8;
  const n = Math.floor(data.length / (bytes * ch));
  const samples = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let c = 0; c < ch; c++) {
      const o = (i * ch + c) * bytes;
      sum += isFloat32 ? data.readFloatLE(o) : data.readInt16LE(o) / 32768;
    }
    samples[i] = sum / ch;
  }
  return { samples, sampleRate: fmt.sampleRate };
}

module.exports = { readWav };
