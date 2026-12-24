'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { languageTag, engineRowModel } = require('../ai/ai-choice.js');

const view = (id, status, langs, extra) => Object.assign({
  id, status, entry: status === 'unsupported' ? null : { id },
  facts: { tier: 'light', languages: langs, memoryMB: 300, punctuation: true },
  speed: { label: 'unknown' },
}, extra);
const state = (models) => ({
  languages: [
    { code: 'he', soniox: true }, { code: 'es', soniox: true }, { code: 'it', soniox: true }, { code: 'xx', soniox: false },
  ],
  models,
});
const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));

test('first run: no model, no key', () => {
  assert.deepStrictEqual(pick(engineRowModel(state([]), 'he', {}, false), ['radios', 'hints', 'startEnabled']),
    { radios: [], hints: ['need-one'], startEnabled: false });
});
test('first run with a key: soniox only, no-backup warning plus the download pointer', () => {
  const m = engineRowModel(state([view('a', 'available', { he: null })]), 'he', {}, true);
  assert.deepStrictEqual(pick(m, ['radios', 'soniox', 'hints', 'startEnabled', 'engine']),
    { radios: [], soniox: true, hints: ['no-backup', 'first-run'], startEnabled: true, engine: 'soniox' });
});
test('soniox only for a language with nothing to download: no-backup only', () => {
  const s = state([view('a', 'available', { es: null }), view('b', 'unsupported', { he: null })]);
  for (const prefs of [{}, { engine: { he: 'soniox' } }]) {
    const m = engineRowModel(s, 'he', prefs, true);
    assert.deepStrictEqual(pick(m, ['radios', 'hints', 'engine']), { radios: [], hints: ['no-backup'], engine: 'soniox' });
  }
});
test('soniox chosen without an offline model warns about no backup', () => {
  const m = engineRowModel(state([]), 'he', { engine: { he: 'soniox' } }, true);
  assert.deepStrictEqual(m.hints, ['no-backup']);
  assert.strictEqual(m.engine, 'soniox');
});
test('a red-labelled model warns but still starts', () => {
  const m = engineRowModel(state([view('a', 'installed', { he: null }, { speed: { label: 'slow' } })]), 'he', {}, false);
  assert.deepStrictEqual(m.hints, ['too-slow']);
  assert.strictEqual(m.startEnabled, true);
  assert.strictEqual(m.radios[0].speed, 'slow');
});
test('one NVIDIA download makes every NVIDIA language ready', () => {
  const s = state([view('nemotron', 'installed', { es: null, it: null }, { facts: { tier: 'accurate', languages: { es: null, it: null }, memoryMB: 900, punctuation: false } })]);
  for (const code of ['es', 'it']) {
    const m = engineRowModel(s, code, {}, false);
    assert.deepStrictEqual(m.radios, [{ value: 'nemotron', tier: 'accurate', speed: 'unknown', noPunctuation: true, source: null }]);
    assert.strictEqual(languageTag(s, code), 'ready');
  }
  assert.strictEqual(languageTag(s, 'he'), 'online');
});
test('only radios that share a tier name their source', () => {
  const f = (tier, name) => ({ facts: { tier, languages: { he: null }, memoryMB: 300, punctuation: true, source: { name, url: 'https://example.org' } } });
  const s = state([view('a', 'installed', {}, f('light', 'ivrit.ai')), view('b', 'installed', {}, f('light', 'Banafo')),
    view('c', 'installed', {}, f('accurate', 'NVIDIA'))]);
  assert.deepStrictEqual(engineRowModel(s, 'he', {}, false).radios.map((r) => [r.value, r.tier, r.source]),
    [['a', 'light', 'ivrit.ai'], ['b', 'light', 'Banafo'], ['c', 'accurate', null]]);
  const one = state([view('a', 'installed', {}, f('light', 'ivrit.ai')), view('c', 'installed', {}, f('accurate', 'NVIDIA'))]);
  assert.deepStrictEqual(engineRowModel(one, 'he', {}, false).radios.map((r) => r.source), [null, null]);
});
test('online-only language hides the offline radio', () => {
  const s = state([view('a', 'installed', { he: null })]);
  const m = engineRowModel(s, 'xx', {}, true);
  assert.deepStrictEqual(pick(m, ['radios', 'soniox', 'startEnabled']), { radios: [], soniox: false, startEnabled: false });
});
test('a saved model wins and a saved soniox choice with offline radios shows no hint', () => {
  const s = state([view('a', 'installed', { he: null }), view('b', 'installed', { he: null })]);
  assert.strictEqual(engineRowModel(s, 'he', { model: { he: 'b' } }, false).modelId, 'b');
  const m = engineRowModel(s, 'he', { engine: { he: 'soniox' } }, true);
  assert.strictEqual(m.engine, 'soniox');
  assert.deepStrictEqual(m.hints, []);
});
test('download tag when a current entry covers it', () => {
  const s = state([view('a', 'available', { he: null }), view('b', 'unsupported', { es: null })]);
  assert.strictEqual(languageTag(s, 'he'), 'download');
  assert.strictEqual(languageTag(s, 'es'), 'online');
});

test('a Start refusal maps its code to the Hebrew and English copy', () => {
  const { refusalText } = require('../ai/ai-choice.js');
  // ai-start answers like this when a download began after the precheck passed.
  assert.deepStrictEqual(refusalText({ ok: false, code: 'download-busy', error: 'Finish or cancel the download first' }, 'engine failed to start'),
    ['יש לסיים או לבטל את ההורדה קודם', 'Finish or cancel the download first']);
  assert.deepStrictEqual(refusalText({ ok: false, code: 'speed-busy' }, 'x'), ['בדיקת מהירות פועלת, נסו שוב בעוד רגע', 'A speed check is running, try again in a moment']);
  assert.deepStrictEqual(refusalText({ ok: false, code: 'model-unknown' }, 'x'), ['המודל אינו מותקן', "This model isn't installed"]);
  assert.deepStrictEqual(refusalText({ ok: false, error: 'No control window' }, 'x'), ['No control window', 'No control window']);
  assert.deepStrictEqual(refusalText({ ok: false, code: 'toString' }, 'fallback'), ['fallback', 'fallback']);
  assert.deepStrictEqual(refusalText(null, 'engine failed to start'), ['engine failed to start', 'engine failed to start']);
});
test('a broken installed model whose list entry is current still tags its language download', () => {
  const broken = view('m1', 'broken', { he: null });
  broken.installed = { id: 'm1' };
  assert.strictEqual(languageTag(state([broken]), 'he'), 'download');
});
test('a broken model whose entry is unsupported or gone tags its language online', () => {
  const noEntry = Object.assign(view('m1', 'broken', { he: null }), { entry: null });
  const old = Object.assign(view('m2', 'broken', { he: null }), { entry: { id: 'm2', supported: false } });
  assert.strictEqual(languageTag(state([noEntry]), 'he'), 'online');
  assert.strictEqual(languageTag(state([old]), 'he'), 'online');
});
