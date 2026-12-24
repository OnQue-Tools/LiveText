'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { popupHeight } = require('../popup-size.js');

test('keeps the wanted height when the work area has room', () => {
  assert.strictEqual(popupHeight(700, 1040, 24), 700);
});
test('clamps to the work area minus the margin on a 150% laptop', () => {
  assert.strictEqual(popupHeight(700, 672, 24), 648);
});
test('never goes below a usable minimum', () => {
  assert.strictEqual(popupHeight(700, 100, 24), 300);
});
test('bad work area values keep the wanted height', () => {
  assert.strictEqual(popupHeight(700, undefined, 24), 700);
  assert.strictEqual(popupHeight(700, NaN, 24), 700);
});
