'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { SPEED, speedLabel, usable, offlineChoices, pickDefaultModel } = require('../ai/model-choice.js');

const view = (id, status, langs) => ({ id, status, facts: { languages: langs || { he: null } } });

test('speed thresholds', () => {
  assert.deepStrictEqual(SPEED, { fits: 0.4, tight: 0.7 });
  assert.deepStrictEqual([0.4, 0.41, 0.7, 0.71, null, undefined].map(speedLabel), ['fits', 'tight', 'tight', 'slow', 'unknown', 'unknown']);
});
test('saved choice wins', () => {
  assert.strictEqual(pickDefaultModel([{ id: 'a', memoryMB: 1200, speed: 'slow' }, { id: 'b', memoryMB: 300, speed: 'fits' }], 'a'), 'a');
  assert.strictEqual(pickDefaultModel([{ id: 'b', memoryMB: 300, speed: 'fits' }], 'gone'), 'b');
});
test('best speed wins, then the lighter model', () => {
  assert.strictEqual(pickDefaultModel([{ id: 'a', memoryMB: 1200, speed: 'tight' }, { id: 'b', memoryMB: 300, speed: 'fits' }]), 'b');
  assert.strictEqual(pickDefaultModel([{ id: 'a', memoryMB: 1200, speed: 'fits' }, { id: 'b', memoryMB: 300, speed: 'fits' }]), 'b');
  assert.strictEqual(pickDefaultModel([{ id: 'a', memoryMB: 300, speed: 'unknown' }, { id: 'b', memoryMB: 300, speed: 'slow' }]), 'a');
  assert.strictEqual(pickDefaultModel([{ id: 'b', memoryMB: 300, speed: 'fits' }, { id: 'a', memoryMB: 300, speed: 'fits' }]), 'a');
});
test('no candidates', () => {
  assert.strictEqual(pickDefaultModel([]), null);
  assert.strictEqual(pickDefaultModel(undefined), null);
});
test('usable statuses', () => {
  for (const s of ['installed', 'update', 'withdrawn']) assert.strictEqual(usable(view('a', s)), true, s);
  for (const s of ['available', 'broken', 'unsupported']) assert.strictEqual(usable(view('a', s)), false, s);
  assert.strictEqual(usable(null), false);
});
test('offlineChoices keeps usable models that cover the language', () => {
  const views = [
    view('a', 'installed', { he: null }),
    view('b', 'available', { he: null }),
    view('c', 'update', { es: 'es-US' }),
    view('d', 'withdrawn', { he: null, es: null }),
  ];
  assert.deepStrictEqual(offlineChoices(views, 'he').map((v) => v.id), ['a', 'd']);
  assert.deepStrictEqual(offlineChoices(views, 'es').map((v) => v.id), ['c', 'd']);
  assert.deepStrictEqual(offlineChoices(views, 'xx'), []);
  assert.deepStrictEqual(offlineChoices(null, 'he'), []);
});
