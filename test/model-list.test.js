'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseModelList, currentEntries, isAllowedFileUrl, LIST_SCHEMA } = require('../ai/model-list.js');

const COMMIT = 'a'.repeat(40);
const HF = (path) => `https://huggingface.co/ivrit-ai/model/resolve/${COMMIT}/${path}`;
const SHA = 'b'.repeat(64);

function valid() {
  return {
    schema: 1,
    models: [{
      id: 'ivrit-he',
      version: '1',
      kind: 'transducer',
      tier: 'accurate',
      languages: { he: null },
      files: [
        { name: 'encoder.onnx', url: HF('encoder.onnx'), size: 1000, sha256: SHA },
        { name: 'decoder.onnx', url: HF('decoder.onnx'), size: 1000, sha256: SHA },
        { name: 'joiner.onnx', url: HF('joiner.onnx'), size: 1000, sha256: SHA },
        { name: 'tokens.txt', url: HF('tokens.txt'), size: 100, sha256: SHA },
        { name: 'licence.txt', url: 'https://onque.io/downloads/livetext-licence-ivrit.txt', size: 50, sha256: SHA },
      ],
      config: { featureDim: 80, encoder: 'encoder.onnx', decoder: 'decoder.onnx', joiner: 'joiner.onnx', tokens: 'tokens.txt' },
      source: { name: 'ivrit.ai', url: 'https://huggingface.co/ivrit-ai' },
      licence: { name: 'Apache-2.0', url: 'https://www.apache.org/licenses/LICENSE-2.0', file: 'licence.txt' },
      downloadMB: 300,
      memoryMB: 800,
      score: { he: { test: 'read speech', value: 5 } },
      realShowTested: { he: true },
    }],
    languages: [{ code: 'he', name: 'Hebrew-native', english: 'Hebrew', dir: 'rtl', charWrap: false, soniox: true }],
  };
}
const parse = (raw) => parseModelList(raw, { knownKinds: ['transducer', 'transducer-lang'], maxSchema: LIST_SCHEMA });
const skipReason = (r) => (r.skipped[0] || {}).reason || '';
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
function mutate(fn) { const l = valid(); fn(l.models[0]); return parse(l); }
function withKind(kind) { return mutate((m) => { m.kind = kind; }); }
function withExtra() { const l = valid(); l.models[0].extra = 1; l.extraTop = 1; return l; }

test('accepts a valid entry', () => {
  const r = parse(valid());
  assert.ok(r.ok);
  assert.strictEqual(r.models.length, 1);
  assert.deepStrictEqual(r.skipped, []);
  const m = r.models[0];
  assert.strictEqual(m.supported, true);
  assert.strictEqual(m.textCase, 'as-is');
  assert.strictEqual(m.punctuation, true);
  assert.strictEqual(m.withdrawn, false);
  assert.deepStrictEqual(m.config.endpoint, { rule1: 2.4, rule2: 1.0, rule3: 10 });
  assert.strictEqual(r.languages.length, 1);
  assert.strictEqual(r.languages[0].code, 'he');
});
test('rejects unpinned URLs', () => {
  const r = mutate((m) => { m.files[0].url = 'https://huggingface.co/ivrit-ai/model/resolve/main/encoder.onnx'; });
  assert.strictEqual(r.models.length, 0);
  assert.match(skipReason(r), /pinned/);
});
test('rejects http and unknown hosts', () => {
  const urls = [
    `http://huggingface.co/o/r/resolve/${COMMIT}/a.onnx`,
    `https://example.com/o/r/resolve/${COMMIT}/a.onnx`,
    'https://onque.io.evil.com/downloads/a',
  ];
  for (const url of urls) {
    const r = mutate((m) => { m.files[0].url = url; });
    assert.strictEqual(r.models.length, 0, url);
    assert.match(skipReason(r), /pinned/);
  }
  assert.strictEqual(isAllowedFileUrl(HF('a/b.onnx')), true);
  assert.strictEqual(isAllowedFileUrl('https://onque.io/downloads/x.txt'), true);
  assert.strictEqual(isAllowedFileUrl(null), false);
});
test('rejects path-like file names', () => {
  for (const name of ['../x', 'a/b', 'a\\b', 'a..b']) {
    const r = mutate((m) => { m.files[0].name = name; });
    assert.strictEqual(r.models.length, 0, name);
    assert.match(skipReason(r), /name/);
  }
});
test('config must point at listed files', () => {
  const r = mutate((m) => { m.config.encoder = 'missing.onnx'; });
  assert.strictEqual(r.models.length, 0);
  assert.match(skipReason(r), /config/);
});
test('endpoint out of range is skipped', () => {
  const r = mutate((m) => { m.config.endpoint = { rule1: 2.4, rule2: 1, rule3: 500 }; });
  assert.strictEqual(r.models.length, 0);
  assert.match(skipReason(r), /config/);
  const ok = mutate((m) => { m.config.endpoint = { rule3: 30 }; });
  assert.deepStrictEqual(ok.models[0].config.endpoint, { rule1: 2.4, rule2: 1.0, rule3: 30 });
});
test('transducer-lang needs locale values', () => {
  const r = mutate((m) => { m.kind = 'transducer-lang'; m.languages = { es: null }; });
  assert.strictEqual(r.models.length, 0);
  assert.match(skipReason(r), /languages/);
  const ok = mutate((m) => { m.kind = 'transducer-lang'; m.languages = { es: 'es-US' }; });
  assert.strictEqual(ok.models.length, 1);
  const bad = mutate((m) => { m.languages = { he: 'he-IL' }; });
  assert.match(skipReason(bad), /languages/);
});
test('unknown kind is kept as unsupported', () => {
  const m = withKind('ctc-x').models[0];
  assert.strictEqual(m.supported, false);
  const r = mutate((e) => { e.kind = 'ctc-x'; delete e.files; delete e.config; });
  assert.strictEqual(r.models.length, 1);
  assert.strictEqual(r.models[0].supported, false);
});
test('a malformed entry does not sink the list', () => {
  const r = parse({ ...valid(), models: [valid().models[0], { id: 7 }] });
  assert.strictEqual(r.models.length, 1);
  assert.strictEqual(r.skipped.length, 1);
  assert.strictEqual(r.skipped[0].index, 1);
});
test('newer schema is refused', () => {
  assert.deepStrictEqual(pick(parse({ ...valid(), schema: 2 }), ['ok', 'error']), { ok: false, error: 'newer schema' });
});
test('not an object is refused', () => {
  assert.strictEqual(parse('<html>').ok, false);
  assert.strictEqual(parse({ ...valid(), schema: 'x' }).ok, false);
});
test('unknown fields are dropped', () => {
  const r = parse(withExtra());
  assert.ok(!('extra' in r.models[0]));
  assert.ok(!('extraTop' in r));
  const c = mutate((m) => { m.config.evil = 'x'; });
  assert.ok(!('evil' in c.models[0].config));
});
test('field validation: tier, sizes, hashes, https, scores', () => {
  const cases = [
    [(m) => { m.tier = 'x'; }, /tier/],
    [(m) => { m.id = 'Bad Id'; }, /id/],
    [(m) => { m.version = 'a/b'; }, /version/],
    [(m) => { m.files[0].sha256 = 'ABC'; }, /sha256/],
    [(m) => { m.files[0].size = 1.5; }, /size/],
    [(m) => { m.files[1].name = m.files[0].name; }, /name/],
    [(m) => { m.source.url = 'http://x.io'; }, /source/],
    [(m) => { m.licence.file = 'nope.txt'; }, /licence/],
    [(m) => { m.downloadMB = -1; }, /downloadMB/],
    [(m) => { m.score.he.value = 101; }, /score/],
    [(m) => { m.config.featureDim = 64; }, /config/],
  ];
  for (const [fn, re] of cases) {
    const r = mutate(fn);
    assert.strictEqual(r.models.length, 0, String(re));
    assert.match(skipReason(r), re);
  }
});
test('current entry is the last non-withdrawn one per id', () => {
  const a = parse(valid()).models[0];
  const v2 = { ...a, version: '2', withdrawn: true };
  const v3 = { ...a, id: 'other' };
  const map = currentEntries([a, v2, v3]);
  assert.strictEqual(map.get('ivrit-he').version, '1');
  assert.ok(map.has('other'));
  assert.ok(!currentEntries([v2]).has('ivrit-he'));
});
test('garbage input never throws', () => {
  const huge = 'x'.repeat(5e6);
  const inputs = [null, undefined, 0, 7, NaN, true, [], [1, 2], 'str', huge, {}, { schema: 1 }, { schema: 1, models: 'x' },
    { schema: 1, models: [null, 1, 'a', [], { id: huge, version: huge, languages: huge, files: huge }] },
    { schema: 1, models: [{ id: 'a', version: '1', kind: 5, tier: {}, languages: { he: {} }, files: [null, { name: {} }], config: [] }], languages: [null, 1, { code: {} }] },
    { schema: 1, models: Array(1000).fill({}) }, { schema: 1.5 }, { schema: -1 }];
  const deep = {};
  let cur = deep;
  for (let i = 0; i < 5000; i++) { cur.a = {}; cur = cur.a; }
  inputs.push(deep, { schema: 1, models: [deep] });
  inputs.push({ schema: 1, get models() { throw new Error('boom'); } });
  for (const raw of inputs) {
    assert.doesNotThrow(() => parse(raw));
    assert.doesNotThrow(() => parseModelList(raw, undefined));
  }
  assert.strictEqual(parse(null).ok, false);
});

test('hostile URLs are rejected', () => {
  const bad = [
    `https://huggingface.co.evil.com/o/r/resolve/${COMMIT}/a.onnx`,
    `https://huggingface.co@evil.com/o/r/resolve/${COMMIT}/a.onnx`,
    'https://onque.io@evil.com/downloads/x',
    `https://huggingface.co/o/r/resolve/${COMMIT}/%2e%2e/x`,
    `https://huggingface.co/o/r/resolve/${COMMIT}/..%2fmain/x`,
    `https://huggingface.co/o/r/resolve/${COMMIT}//x`,
    `https://huggingface.co/o/r/resolve/${COMMIT}/a/../x`,
    `https://huggingface.co/o/r/resolve/${'A'.repeat(40)}/x`,
    `https://huggingface.co/o/r/resolve/${'a'.repeat(41)}/x`,
    `https://huggingface.co/o/r/resolve/${'a'.repeat(39)}/x`,
    'https://onque.io/downloads/%2e%2e/x',
    'https://onque.io/downloads//x',
    'https://onque.io/downloads/a/b',
  ];
  for (const url of bad) {
    assert.strictEqual(isAllowedFileUrl(url), false, url);
    const r = mutate((m) => { m.files[0].url = url; });
    assert.strictEqual(r.models.length, 0, url);
    assert.match(skipReason(r), /pinned/);
  }
});
test('__proto__ and constructor keys never get in', () => {
  const before = Object.keys(Object.prototype).length;
  const base = JSON.stringify(valid());
  const withKey = (field, key) => {
    const l = JSON.parse(base);
    const m = l.models[0];
    m[field] = JSON.parse(`{"${key}": ${field === 'languages' ? 'null' : '{"test":"t","value":1}'}}`);
    return parse(l);
  };
  for (const field of ['languages', 'score']) {
    for (const key of ['__proto__', 'constructor']) {
      const r = withKey(field, key);
      assert.strictEqual(r.models.length, 0, field + key);
      assert.strictEqual(r.skipped.length, 1);
    }
  }
  assert.strictEqual(Object.keys(Object.prototype).length, before);
  assert.strictEqual({}.test, undefined);
  assert.strictEqual({}.value, undefined);
});
test('real first-list values are accepted', () => {
  const hf = `https://huggingface.co/ivrit-ai/zipformer2-66m-streaming-he/resolve/${COMMIT}/sherpa-onnx/encoder.int8.onnx`;
  assert.strictEqual(isAllowedFileUrl(hf), true);
  const he = mutate((m) => { m.files[0].url = hf; });
  assert.strictEqual(he.models.length, 1);

  const repo = 'csukuangfj2/sherpa-onnx-nemotron-3.5-asr-streaming-0.6b-560ms-int8-2026-06-11';
  const enc = 'encoder-epoch-99-avg-1-chunk-16-left-128.int8.onnx';
  const nv = mutate((m) => {
    m.id = 'nemotron35-560ms-int8';
    m.version = '1';
    m.kind = 'transducer-lang';
    m.languages = { es: 'es-US', ar: 'ar-AR', ja: 'ja-JP' };
    const u = (f) => `https://huggingface.co/${repo}/resolve/${COMMIT}/${f}`;
    m.files = [
      { name: enc, url: u(enc), size: 1000, sha256: SHA },
      { name: 'decoder.int8.onnx', url: u('decoder.int8.onnx'), size: 1000, sha256: SHA },
      { name: 'joiner.int8.onnx', url: u('joiner.int8.onnx'), size: 1000, sha256: SHA },
      { name: 'tokens.txt', url: u('tokens.txt'), size: 100, sha256: SHA },
      { name: 'LICENCE.txt', url: 'https://onque.io/downloads/livetext-licence-openmdw-1.1.txt', size: 50, sha256: SHA },
    ];
    m.config = { featureDim: 128, encoder: enc, decoder: 'decoder.int8.onnx', joiner: 'joiner.int8.onnx', tokens: 'tokens.txt', endpoint: { rule3: 30 } };
    m.licence.file = 'LICENCE.txt';
  });
  assert.deepStrictEqual(nv.skipped, []);
  assert.strictEqual(nv.models.length, 1);
  assert.strictEqual(nv.models[0].supported, true);
  assert.strictEqual(nv.models[0].config.endpoint.rule3, 30);
  assert.strictEqual(nv.models[0].files[0].name, enc);
});
