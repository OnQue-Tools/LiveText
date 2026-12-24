'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sections, memoryText } = require('../ai/model-rows.js');
const { LANGUAGES } = require('../ai/languages.js');

const NV_LANGS = { en: 'en-US', fr: 'fr-FR', ja: 'ja-JP' };
function view(id, status, o = {}) {
  return {
    id, entry: null, installed: null, status, withdrawnNote: o.withdrawnNote || '',
    facts: {
      tier: o.tier || 'light', languages: o.languages || { he: null },
      source: { name: 'Src', url: 'https://example.org/src' },
      licence: { name: 'MIT', url: 'https://example.org/mit', file: 'LICENCE.txt' },
      downloadMB: 72, memoryMB: 450,
      score: o.score || { he: { test: 'FLEURS read speech', value: 17 } },
      realShowTested: o.real || { he: true }, punctuation: o.punctuation !== false,
    },
    speed: o.speed || { label: 'unknown', ratio: null, language: null },
  };
}
const st = (models, busy = null) => ({ running: false, listStatus: { source: 'dev', error: null }, languages: LANGUAGES, models, busy });
const find = (secs, code) => secs.find((s) => s.code === code);

test('one NVIDIA entry appears under each of its languages with also-adds', () => {
  const nv = view('nv', 'available', { tier: 'accurate', languages: NV_LANGS, score: { en: { test: 'T', value: 10 }, fr: { test: 'T', value: 11 }, ja: { test: 'T', value: 9 } }, real: { en: false, fr: false, ja: false } });
  const secs = sections(st([nv]), 'en');
  assert.deepStrictEqual(secs.map((s) => s.code), ['en', 'fr', 'ja']);
  for (const s of secs) assert.strictEqual(s.rows.length, 1);
  const row = find(secs, 'fr').rows[0];
  assert.strictEqual(row.id, 'nv');
  assert.deepStrictEqual(row.alsoAdds, ['en', 'ja']);
  assert.strictEqual(row.tierWord, 'accurate');
  assert.strictEqual(row.sourceName, 'Src');
  assert.strictEqual(row.licenceName, 'MIT');
  assert.strictEqual(row.realShow, false);
  assert.strictEqual(row.noPunctuation, false);
  assert.strictEqual(row.downloadMB, 72);
  assert.strictEqual(row.memoryText, '450 MB');
});

test('actions follow status', () => {
  const secs = sections(st([
    view('a', 'available'), view('i', 'installed'), view('u', 'update'),
    view('b', 'broken'), view('w', 'withdrawn', { withdrawnNote: 'bad' }), view('x', 'unsupported'),
  ]), 'he');
  const acts = Object.fromEntries(secs[0].rows.map((r) => [r.id, r.actions]));
  // Remove comes first, at the inner end of the right-aligned group: its wider armed label
  // ("Click again to remove") grows into free space and moves no other button.
  assert.deepStrictEqual(acts, {
    a: ['download'], i: ['remove', 'check'], u: ['remove', 'update', 'check'],
    b: ['remove', 'download'], w: ['remove'], x: [],
  });
  const notes = Object.fromEntries(secs[0].rows.map((r) => [r.id, r.note && r.note.kind]));
  assert.strictEqual(notes.w, 'withdrawn');
  assert.strictEqual(notes.x, 'newer');
  assert.strictEqual(secs[0].rows.find((r) => r.id === 'w').note.text, 'bad');
});

test('a withdrawn version offers Update when the list has a current one', () => {
  const w = (id, entry) => Object.assign(view(id, 'withdrawn', { withdrawnNote: 'bad' }), { installed: { id, version: '1' }, entry });
  const rows = sections(st([
    w('up', { id: 'up', version: '2', supported: true }),
    w('none', null),
    w('newer', { id: 'newer', version: '2', supported: false }),
  ]), 'he')[0].rows;
  const acts = Object.fromEntries(rows.map((r) => [r.id, r.actions]));
  assert.deepStrictEqual(acts, { up: ['remove', 'update'], none: ['remove'], newer: ['remove'] });
  assert.strictEqual(rows.find((r) => r.id === 'up').note.kind, 'withdrawn', 'the note still says why');
  const busy = sections(st([w('up', { id: 'up', version: '2', supported: true }), view('a', 'available')], { kind: 'download', id: 'a', doneBytes: 1, totalBytes: 2 }), 'he')[0].rows;
  assert.ok(busy.find((r) => r.id === 'up').disabled.includes('update'));
});

test('download in progress disables other downloads', () => {
  const busy = { kind: 'download', id: 'a', doneBytes: 10, totalBytes: 100 };
  const rows = sections(st([view('a', 'available'), view('b', 'available'), view('i', 'installed')], busy), 'he')[0].rows;
  const a = rows.find((r) => r.id === 'a');
  const b = rows.find((r) => r.id === 'b');
  const i = rows.find((r) => r.id === 'i');
  assert.deepStrictEqual(a.actions, ['cancel']);
  assert.deepStrictEqual(a.progress, { doneBytes: 10, totalBytes: 100 });
  assert.deepStrictEqual(b.actions, ['download']);
  assert.ok(b.disabled.includes('download'));
  assert.ok(i.disabled.includes('check'));
  assert.ok(!i.disabled.includes('remove'));
});

test('a running speed check disables downloads and marks the row', () => {
  const rows = sections(st([view('a', 'available'), view('i', 'installed')], { kind: 'speed', id: 'i' }), 'he')[0].rows;
  assert.strictEqual(rows.find((r) => r.id === 'i').checking, true);
  assert.ok(rows.find((r) => r.id === 'i').disabled.includes('remove'));
  assert.ok(rows.find((r) => r.id === 'a').disabled.includes('download'));
});

test('character-error languages show characters', () => {
  const m = view('nv', 'available', { languages: NV_LANGS, score: { en: { test: 'T', value: 10 }, ja: { test: 'FLEURS', value: 9 } } });
  const secs = sections(st([m]), 'en');
  assert.deepStrictEqual(find(secs, 'ja').rows[0].score, { value: 9, unit: 'characters', test: 'FLEURS' });
  assert.deepStrictEqual(find(secs, 'en').rows[0].score, { value: 10, unit: 'words', test: 'T' });
  assert.strictEqual(find(secs, 'fr').rows[0].score, null);
});

test('Korean is scored by characters like the evaluator, Thai by words', () => {
  const m = view('nv', 'available', { languages: { ko: 'ko-KR', th: 'th-TH' }, score: { ko: { test: 'FLEURS', value: 8 }, th: { test: 'T', value: 12 } } });
  const secs = sections(st([m]), 'ko');
  assert.deepStrictEqual(find(secs, 'ko').rows[0].score, { value: 8, unit: 'characters', test: 'FLEURS' });
  assert.deepStrictEqual(find(secs, 'th').rows[0].score, { value: 12, unit: 'words', test: 'T' });
});

test('memory text', () => {
  assert.deepStrictEqual([300, 999, 1000, 1250].map(memoryText), ['300 MB', '999 MB', '1.0 GB', '1.3 GB']);
});

test('online-only focus language gets its own section, first', () => {
  const secs = sections(st([view('a', 'available')]), 'de');
  assert.deepStrictEqual(secs.map((s) => [s.code, s.onlineOnly]), [['de', true], ['he', false]]);
  assert.deepStrictEqual(secs[0].rows, []);
  assert.ok(secs[0].title.includes('German'));
});

test('sections sort by English name after the focus language', () => {
  const m = view('m', 'available', { languages: { he: null, fr: null, de: null }, score: {}, real: {} });
  assert.deepStrictEqual(sections(st([m]), 'he').map((s) => s.code), ['he', 'fr', 'de']);
  assert.deepStrictEqual(sections(st([m]), null).map((s) => s.code), ['fr', 'de', 'he']);
});

test('speed label comes from the view', () => {
  const m = view('m', 'installed', { speed: { label: 'fits', ratio: 0.2, language: 'he' } });
  assert.strictEqual(sections(st([m]), 'he')[0].rows[0].speed, 'fits');
});

test('megabytes uses 1,000,000 bytes like the list and the disk error', () => {
  const { megabytes } = require('../ai/model-rows.js');
  assert.strictEqual(megabytes(682000000), 682);
  assert.strictEqual(megabytes(681600000), 682);
  assert.strictEqual(megabytes(0), 0);
  assert.strictEqual(megabytes(651 * 1048576), 683);
});
