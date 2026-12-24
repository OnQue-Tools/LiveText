'use strict';
// Dev tool: downloads the first N FLEURS test recordings (with a transcript) of each language.
//   node scripts/fetch-test-set.js <code...> [--n 60] [--force]
// Writes test-data/fleurs/<fleursCode>/wav/*.wav and refs.json ([{ file, raw, norm }]).
// Streams test.tar.gz and stops as soon as the wanted recordings are found.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { Readable } = require('stream');
const { FLEURS, parseTsv } = require('./lib/fleurs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'test-data', 'fleurs');
const BASE = 'https://huggingface.co/datasets/google/fleurs/resolve/main/data/';
const UA = { 'User-Agent': 'LiveText-dev' };

function octal(buf) { return parseInt(buf.toString('ascii').replace(/\0.*$/, '').trim() || '0', 8); }

// Reads a tar stream (async iterable of Buffers) and calls onFile(baseName, data) for each regular
// file; stops (returns) when onFile returns true. Handles ustar prefixes, GNU long names and pax paths.
async function readTar(chunks, onFile) {
  let buf = Buffer.alloc(0);
  const it = chunks[Symbol.asyncIterator]();
  async function need(n) {
    while (buf.length < n) {
      const { value, done } = await it.next();
      if (done) return false;
      buf = Buffer.concat([buf, value]);
    }
    return true;
  }
  let longName = null;
  for (;;) {
    if (!(await need(512))) return;
    const h = buf.subarray(0, 512);
    if (h.every((b) => b === 0)) return;
    const size = octal(h.subarray(124, 136));
    const type = String.fromCharCode(h[156] || 48);
    let name = h.toString('utf8', 0, 100).replace(/\0.*$/, '');
    const prefix = h.toString('utf8', 345, 500).replace(/\0.*$/, '');
    if (prefix) name = prefix + '/' + name;
    const padded = Math.ceil(size / 512) * 512;
    if (!(await need(512 + padded))) throw new Error('tar ended inside ' + name);
    const data = buf.subarray(512, 512 + size);
    if (type === 'L') longName = data.toString('utf8').replace(/\0.*$/, '');
    else if (type === 'x') {
      const m = /\d+ path=([^\n]*)\n/.exec(data.toString('utf8'));
      if (m) longName = m[1];
    } else if (type === '0' || type === '\0') {
      const full = longName || name;
      longName = null;
      if (onFile(path.basename(full), Buffer.from(data))) return;
    } else longName = null;
    buf = buf.subarray(512 + padded);
  }
}

async function fetchOk(url, signal) {
  const res = await fetch(url, { headers: UA, redirect: 'follow', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return res;
}

async function fetchLanguage(code, n, force) {
  const fleurs = FLEURS[code];
  if (!fleurs) throw new Error(`unknown language code "${code}" (known: ${Object.keys(FLEURS).join(' ')})`);
  const dir = path.join(OUT, fleurs);
  const wavDir = path.join(dir, 'wav');
  const refsFile = path.join(dir, 'refs.json');
  if (!force) {
    try {
      const refs = JSON.parse(fs.readFileSync(refsFile, 'utf8'));
      if (refs.length >= n && refs.slice(0, n).every((r) => fs.existsSync(path.join(wavDir, r.file)))) {
        console.log(`${code} (${fleurs}): already have ${refs.length} recordings`);
        return;
      }
    } catch (_) { /* fetch it */ }
  }
  const tsv = await (await fetchOk(BASE + fleurs + '/test.tsv')).text();
  const rows = parseTsv(tsv, n);
  if (rows.length < n) console.warn(`${code}: test.tsv has only ${rows.length} rows with a transcript`);
  const wanted = new Map(rows.map((r) => [r.file, r]));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(wavDir, { recursive: true });

  const ctrl = new AbortController();
  const res = await fetchOk(BASE + fleurs + '/audio/test.tar.gz', ctrl.signal);
  const gunzip = zlib.createGunzip();
  const src = Readable.fromWeb(res.body);
  src.on('error', (e) => gunzip.destroy(e));
  src.pipe(gunzip);
  const got = new Set();
  try {
    await readTar(gunzip, (name, data) => {
      if (!wanted.has(name)) return false;
      fs.writeFileSync(path.join(wavDir, name), data);
      got.add(name);
      return got.size === wanted.size;
    });
  } finally {
    ctrl.abort();
    src.destroy();
    gunzip.destroy();
  }
  const refs = rows.filter((r) => got.has(r.file));
  if (refs.length < rows.length) console.warn(`${code}: ${rows.length - refs.length} recordings were not found in the archive`);
  fs.writeFileSync(refsFile, JSON.stringify(refs, null, 1) + '\n');
  console.log(`${code} (${fleurs}): ${refs.length} recordings`);
}

async function main() {
  const codes = [];
  let n = 60;
  let force = false;
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--n') n = Number(a[++i]);
    else if (a[i] === '--force') force = true;
    else codes.push(a[i]);
  }
  if (!codes.length || !(n > 0)) {
    console.error('Usage: node scripts/fetch-test-set.js <code...> [--n 60] [--force]');
    process.exit(2);
  }
  for (const c of codes) await fetchLanguage(c, n, force);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });

module.exports = { readTar };
