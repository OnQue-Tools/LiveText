'use strict';
// Dev tool: builds ai/assets/speed-check-16k.wav, the clip the speed check runs on.
//   node scripts/make-speed-clip.js
// Joins en_us FLEURS test recordings (test-data/fleurs, see fetch-test-set.js) in refs.json order
// until there are at least 20 s, cuts to exactly 20.0 s, writes 16-bit PCM mono 16 kHz.
const fs = require('fs');
const path = require('path');
const { readWav } = require('./lib/wav');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, 'test-data', 'fleurs', 'en_us');
const OUT = path.join(ROOT, 'ai', 'assets', 'speed-check-16k.wav');
const RATE = 16000;
const TOTAL = 20 * RATE;

function wavBytes(samples) {
  const header = Buffer.alloc(44);
  const dataBytes = samples.length * 2;
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + dataBytes, 4);
  header.write('WAVEfmt ', 8, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(RATE, 24);
  header.writeUInt32LE(RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(dataBytes, 40);
  const body = Buffer.alloc(dataBytes);
  for (let i = 0; i < samples.length; i++) {
    body.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32768))), i * 2);
  }
  return Buffer.concat([header, body]);
}

function main() {
  const refs = JSON.parse(fs.readFileSync(path.join(DIR, 'refs.json'), 'utf8'));
  const parts = [];
  const used = [];
  let have = 0;
  for (const r of refs) {
    if (have >= TOTAL) break;
    const { samples, sampleRate } = readWav(path.join(DIR, 'wav', r.file));
    if (sampleRate !== RATE) throw new Error(`${r.file} is ${sampleRate} Hz, expected ${RATE}`);
    parts.push(samples);
    used.push(r.file.replace(/\.wav$/, ''));
    have += samples.length;
  }
  if (have < TOTAL) throw new Error(`only ${(have / RATE).toFixed(1)} s of audio in ${DIR}`);
  const all = new Float32Array(have);
  let off = 0;
  for (const p of parts) { all.set(p, off); off += p.length; }
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, wavBytes(all.subarray(0, TOTAL)));
  console.log(`wrote ${OUT} (${fs.statSync(OUT).size} bytes)`);
  console.log('recording ids: ' + used.join(', '));
}

main();
