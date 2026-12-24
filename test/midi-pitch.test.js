'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { ccToPitch } = require('../midi-pitch.js');

const today = (v) => ((v / 127) * 20) - 10; // the mapping before the dead zone
const DEAD = [61, 62, 63, 64, 65, 66]; // a centred fader rests or jitters here

test('the ends of the fader give full speed', () => {
  assert.strictEqual(ccToPitch(0), -10);
  assert.strictEqual(ccToPitch(127), 10);
});

test('a centred fader gives exactly 0, from CC 61 to 66', () => {
  for (const v of DEAD) assert.strictEqual(ccToPitch(v), 0, 'CC ' + v);
});

test('every other value keeps the old mapping', () => {
  for (let v = 0; v <= 127; v++) {
    if (DEAD.includes(v)) continue;
    assert.strictEqual(ccToPitch(v), today(v), 'CC ' + v);
  }
  assert.ok(ccToPitch(60) < 0 && ccToPitch(67) > 0);
});
