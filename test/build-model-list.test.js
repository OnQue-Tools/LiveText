'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { assembleList, sourceToModel, modelCacheDir } = require('../scripts/build-model-list');
const { parseModelList } = require('../ai/model-list.js');
const { LANGUAGES } = require('../ai/languages.js');

const REV_A = 'a'.repeat(40);
const REV_B = 'b'.repeat(40);
const SHA = (c) => c.repeat(64);
const names = (e, d, j, t) => ({ encoder: e, decoder: d, joiner: j, tokens: t });

const S = [
  { id: 'he-x', version: '1', kind: 'transducer', tier: 'light', repo: 'own/he-repo', pathPrefix: 'sub/', revision: REV_A,
    config: { ...names('e.onnx', 'd.onnx', 'j.onnx', 'tokens.txt'), featureDim: 80, modelType: 'zipformer2' },
    languages: { he: null }, textCase: 'as-is', punctuation: true,
    licence: { name: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/', file: 'cc-by-4.0' },
    source: { name: 'ivrit.ai', url: 'https://huggingface.co/own/he-repo' }, realShowTested: { he: true } },
  { id: 'multi-x', version: '1', kind: 'transducer-lang', tier: 'accurate', repo: 'own/multi', pathPrefix: '', revision: REV_B,
    config: { ...names('e.onnx', 'd.onnx', 'j.onnx', 'tokens.txt'), featureDim: 128, endpoint: { rule3: 30 } },
    languages: { en: 'en-US', fr: 'fr-FR' }, textCase: 'as-is', punctuation: true,
    licence: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', file: 'apache-2.0' },
    source: { name: 'NVIDIA', url: 'https://huggingface.co/own/multi' }, realShowTested: { en: false, fr: false } },
];
const facts = (c) => ({
  'e.onnx': { size: 1500000, sha256: SHA(c) }, 'd.onnx': { size: 500000, sha256: SHA(c) },
  'j.onnx': { size: 400000, sha256: SHA(c) }, 'tokens.txt': { size: 10000, sha256: SHA(c) },
  'LICENCE.txt': { size: 11000, sha256: SHA('f') },
});
const F = { 'he-x': facts('1'), 'multi-x': facts('2') };
const good = (o) => ({ score: 20, emptyLines: 0, wrongScriptLines: 0, forcedBreakLoss: 0, noiseWords: 0, rssPeakMB: 300, ...o });
const R = () => ({
  'he-x': { he: good({ score: 21.8, rssPeakMB: 410, revision: REV_A }) },
  'multi-x': { en: good({ score: 10.4, rssPeakMB: 1010, revision: REV_B }), fr: good({ score: 15.6, rssPeakMB: 900, revision: REV_B }) },
});
const OPTS = { knownKinds: ['transducer', 'transducer-lang'], maxSchema: 1 };

test('assembled list parses with nothing skipped', () => {
  const { list, failures } = assembleList(S, F, R(), LANGUAGES, { heId: 'he-x' });
  assert.deepStrictEqual(failures, []);
  const p = parseModelList(list, OPTS);
  assert.ok(p.ok);
  assert.deepStrictEqual(p.skipped, []);
  assert.strictEqual(p.models.length, 2);
  assert.strictEqual(p.languages.length, LANGUAGES.length);
  assert.strictEqual(list.schema, 1);
});

test('a failing result is a failure, never listed', () => {
  const r = R();
  r['multi-x'].fr = good({ score: 30 });
  const { list, failures } = assembleList(S, F, r, LANGUAGES, { heId: 'he-x' });
  assert.strictEqual(failures.length, 1);
  assert.match(failures[0], /multi-x/);
  assert.match(failures[0], /fr/);
  assert.ok(!list.models.some((m) => m.id === 'multi-x' && m.languages.fr));
});

test('a result run on another revision is a failure, never listed', () => {
  const r = R();
  r['multi-x'].fr.revision = REV_A;
  const { list, failures } = assembleList(S, F, r, LANGUAGES, { heId: 'he-x' });
  assert.strictEqual(failures.length, 1);
  assert.match(failures[0], /multi-x.*fr.*revision/);
  assert.ok(!list.models.some((m) => m.id === 'multi-x' && m.languages.fr));
  delete r['multi-x'].fr.revision;
  assert.ok(assembleList(S, F, r, LANGUAGES, { heId: 'he-x' }).failures.some((f) => /revision/.test(f)));
});

test('a missing result is a failure', () => {
  const r = R();
  delete r['multi-x'].en;
  const { failures } = assembleList(S, F, r, LANGUAGES, { heId: 'he-x' });
  assert.strictEqual(failures.length, 1);
  assert.match(failures[0], /multi-x.*en.*missing/);
});

test('a missing Hebrew bar is a failure', () => {
  const r = R();
  delete r['he-x'];
  const { failures } = assembleList(S, F, r, LANGUAGES, { heId: 'he-x' });
  assert.ok(failures.some((f) => /bar/.test(f)));
});

test('urls are pinned to the source revision', () => {
  const { list } = assembleList(S, F, R(), LANGUAGES, { heId: 'he-x' });
  for (const m of list.models) {
    const rev = S.find((s) => s.id === m.id).revision;
    for (const f of m.files.filter((x) => x.name !== 'LICENCE.txt')) {
      assert.ok(f.url.startsWith('https://huggingface.co/'));
      assert.ok(f.url.includes('/resolve/' + rev + '/'), f.url);
    }
  }
  const he = list.models[0];
  assert.strictEqual(he.files[0].url, 'https://huggingface.co/own/he-repo/resolve/' + REV_A + '/sub/e.onnx');
  assert.strictEqual(he.files[0].name, 'e.onnx');
});

test('an unpinned revision is a failure', () => {
  const s = S.map((x) => ({ ...x }));
  s[0].revision = 'main';
  assert.ok(assembleList(s, F, R(), LANGUAGES, { heId: 'he-x' }).failures.some((f) => /revision/.test(f)));
});

test('licence is an extra onque.io file', () => {
  const { list } = assembleList(S, F, R(), LANGUAGES, { heId: 'he-x' });
  const he = list.models[0];
  const lic = he.files[he.files.length - 1];
  assert.deepStrictEqual(lic, { name: 'LICENCE.txt', url: 'https://onque.io/downloads/livetext-licence-cc-by-4.0.txt', size: 11000, sha256: SHA('f') });
  assert.deepStrictEqual(he.licence, { name: 'CC-BY-4.0', url: 'https://creativecommons.org/licenses/by/4.0/', file: 'LICENCE.txt' });
});

test('downloadMB and memoryMB are computed', () => {
  const { list } = assembleList(S, F, R(), LANGUAGES, { heId: 'he-x' });
  const [he, multi] = list.models;
  assert.strictEqual(he.downloadMB, 2); // 2.421 MB including the licence
  assert.strictEqual(he.memoryMB, 450); // 410 rounds up to 450
  assert.strictEqual(multi.memoryMB, 1050); // highest 1010 rounds up to 1050
  assert.deepStrictEqual(he.score, { he: { test: 'FLEURS read speech', value: 22 } });
  assert.deepStrictEqual(multi.score.en, { test: 'FLEURS read speech', value: 10 });
  assert.deepStrictEqual(he.realShowTested, { he: true });
});

test('memoryMB on an exact multiple of 50 stays', () => {
  const r = R();
  r['he-x'].he = good({ score: 21.8, rssPeakMB: 400, revision: REV_A });
  assert.strictEqual(assembleList(S, F, r, LANGUAGES, { heId: 'he-x' }).list.models[0].memoryMB, 400);
});

test('sourceToModel returns the OfflineModel shape', () => {
  const m = sourceToModel(S[1], '/some/dir', 'fr');
  assert.deepStrictEqual(m, {
    id: 'multi-x', version: '1', dir: '/some/dir', kind: 'transducer-lang',
    config: { encoder: 'e.onnx', decoder: 'd.onnx', joiner: 'j.onnx', tokens: 'tokens.txt', featureDim: 128, endpoint: { rule1: 2.4, rule2: 1.0, rule3: 30 } },
    textCase: 'as-is', language: 'fr', languageValue: 'fr-FR',
  });
  const h = sourceToModel(S[0], '/d', 'he');
  assert.strictEqual(h.config.modelType, 'zipformer2');
  assert.deepStrictEqual(h.config.endpoint, { rule1: 2.4, rule2: 1.0, rule3: 10 });
  assert.strictEqual(h.languageValue, null);
});

test('modelCacheDir is under test-data/model-cache', () => {
  assert.match(modelCacheDir('he-x').replace(/\\/g, '/'), /test-data\/model-cache\/he-x$/);
});

test('loadResults indexes <id>__<code>.json files by model and language, falling back to the file name', () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const { loadResults } = require('../scripts/build-model-list');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'results-'));
  try {
    fs.writeFileSync(path.join(dir, 'he-x__he.json'), JSON.stringify({ model: 'he-x', language: 'he', score: 1 }));
    fs.writeFileSync(path.join(dir, 'multi-x__fr.json'), JSON.stringify({ score: 2 }));
    fs.writeFileSync(path.join(dir, 'odd__zz.json'), JSON.stringify({ model: 'multi-x', language: 'en', score: 3 }));
    fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify({ score: 9 }));
    fs.writeFileSync(path.join(dir, 'bad__xx.json'), '{not json');
    const r = loadResults(dir);
    assert.strictEqual(r['he-x'].he.score, 1);
    assert.strictEqual(r['multi-x'].fr.score, 2);
    assert.strictEqual(r['multi-x'].en.score, 3);
    assert.deepStrictEqual(Object.keys(r).sort(), ['he-x', 'multi-x']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepStrictEqual(loadResults(path.join(dir, 'nope')), {});
});

// ---- fetch hardening (injected fetch, no network) ----
const fsx = require('fs');
const osx = require('os');
const pathx = require('path');
const cryptox = require('crypto');
const { fetchSource, downloadVerified } = require('../scripts/build-model-list');

const bodyOf = (bufs) => ({ [Symbol.asyncIterator]: async function* () { for (const b of bufs) yield b; } });
const resp = (bufs, headers = {}) => ({
  ok: true, status: 200,
  headers: { get: (k) => (headers[k.toLowerCase()] === undefined ? null : String(headers[k.toLowerCase()])) },
  body: bodyOf(bufs),
});
const tmpDir = () => fsx.mkdtempSync(pathx.join(osx.tmpdir(), 'fetch-'));
const sha = (b) => cryptox.createHash('sha256').update(b).digest('hex');

test('a stalled download times out and leaves no file', async () => {
  const dir = tmpDir();
  try {
    const dest = pathx.join(dir, 'f.partial');
    const stalled = { ok: true, status: 200, headers: { get: () => null },
      body: { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) } };
    await assert.rejects(downloadVerified('https://x/y', dest, null, async () => stalled, 50), /stalled/);
    assert.ok(!fsx.existsSync(dest));
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
});

test('a size mismatch against Content-Length fails and leaves no cached file', async () => {
  const dir = tmpDir();
  try {
    const s = { ...S[0], id: 'he-x', revision: REV_A };
    const fetchFn = async (url) => {
      if (url.includes('/tree/')) return { ok: true, json: async () => [] };
      return resp([Buffer.from('abc')], { 'content-length': 10 });
    };
    // the tree lists nothing, so also check the direct download path
    await assert.rejects(downloadVerified('https://x/y', pathx.join(dir, 'a.partial'), null, fetchFn), /Content-Length/);
    assert.ok(!fsx.existsSync(pathx.join(dir, 'a.partial')));
    const treeFetch = async (url) => {
      if (url.includes('/tree/')) {
        return { ok: true, json: async () => ['e.onnx', 'd.onnx', 'j.onnx', 'tokens.txt'].map((n) => ({ type: 'file', path: 'sub/' + n, size: 3 })) };
      }
      return resp([Buffer.from('abc')], { 'content-length': 10 });
    };
    await assert.rejects(fetchSource(s, dir, { fetchFn: treeFetch, quiet: true }), /Content-Length/);
    assert.ok(!fsx.existsSync(pathx.join(dir, 'e.onnx')));
    assert.ok(!fsx.existsSync(pathx.join(dir, 'e.onnx.partial')));
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
});

test('a size or lfs sha256 mismatch against the API fails when encoded or without a length', async () => {
  const dir = tmpDir();
  try {
    const f = async () => resp([Buffer.from('abc')], { 'content-encoding': 'gzip' });
    await assert.rejects(downloadVerified('https://x/y', pathx.join(dir, 'a'), { size: 9 }, f), /size mismatch/);
    await assert.rejects(downloadVerified('https://x/y', pathx.join(dir, 'a'), { size: 3, oid: '0'.repeat(64) }, f), /sha256 mismatch/);
    assert.ok(!fsx.existsSync(pathx.join(dir, 'a')));
    const ok = await downloadVerified('https://x/y', pathx.join(dir, 'a'), { size: 3, oid: sha(Buffer.from('abc')) }, f);
    assert.deepStrictEqual(ok, { size: 3, sha256: sha(Buffer.from('abc')) });
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
});

test('facts are written after each file: a crash on file 3 keeps files 1 and 2', async () => {
  const dir = tmpDir();
  try {
    const s = { ...S[0], id: 'he-x', revision: REV_A };
    const names3 = ['e.onnx', 'd.onnx', 'j.onnx', 'tokens.txt'];
    const fetchFn = async (url) => {
      if (url.includes('/tree/')) return { ok: true, json: async () => names3.map((n) => ({ type: 'file', path: 'sub/' + n, size: 3 })) };
      if (url.endsWith('/j.onnx')) throw new Error('boom');
      return resp([Buffer.from('abc')], { 'content-length': 3 });
    };
    await assert.rejects(fetchSource(s, dir, { fetchFn, quiet: true }), /boom/);
    const j = JSON.parse(fsx.readFileSync(pathx.join(dir, 'files.json'), 'utf8'));
    assert.strictEqual(j.revision, REV_A);
    assert.deepStrictEqual(Object.keys(j.files), ['e.onnx', 'd.onnx']);
    assert.strictEqual(j.files['e.onnx'].sha256, sha(Buffer.from('abc')));
    // a rerun downloads only the remaining files
    const seen = [];
    const fetch2 = async (url) => {
      if (url.includes('/tree/')) return fetchFn(url);
      seen.push(url.split('/').pop());
      return resp([Buffer.from('abc')], { 'content-length': 3 });
    };
    const files = await fetchSource(s, dir, { fetchFn: fetch2, quiet: true });
    assert.deepStrictEqual(seen, ['j.onnx', 'tokens.txt']);
    assert.deepStrictEqual(Object.keys(files), names3);
  } finally { fsx.rmSync(dir, { recursive: true, force: true }); }
});
