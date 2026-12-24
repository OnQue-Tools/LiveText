'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { formatElapsed, createPhraseGate } = require('../ai/on-air.js');

test('formatElapsed gives m:ss', () => {
  assert.strictEqual(formatElapsed(0), '0:00');
  assert.strictEqual(formatElapsed(999), '0:00');
  assert.strictEqual(formatElapsed(1000), '0:01');
  assert.strictEqual(formatElapsed(42000), '0:42');
  assert.strictEqual(formatElapsed(59999), '0:59');
  assert.strictEqual(formatElapsed(60000), '1:00');
  assert.strictEqual(formatElapsed(725000), '12:05');
});

test('formatElapsed keeps counting minutes past an hour', () => {
  assert.strictEqual(formatElapsed(3600000), '60:00');
  assert.strictEqual(formatElapsed(3725000), '62:05');
});

test('formatElapsed treats negative or missing input as 0:00', () => {
  assert.strictEqual(formatElapsed(-500), '0:00');
  assert.strictEqual(formatElapsed(undefined), '0:00');
  assert.strictEqual(formatElapsed(NaN), '0:00');
});

test('gate shows every phrase when Clear is never pressed', () => {
  const g = createPhraseGate();
  assert.strictEqual(g.partial(), true);
  assert.strictEqual(g.partial(), true);
  assert.strictEqual(g.final(), true);
  assert.strictEqual(g.final(), true); // a final with no partials before it
});

test('Clear mid-phrase keeps the rest of that phrase and its final off screen', () => {
  const g = createPhraseGate();
  g.partial();
  g.clear();
  assert.strictEqual(g.partial(), false);
  assert.strictEqual(g.partial(), false);
  assert.strictEqual(g.final(), false);
  // The first phrase after it shows normally.
  assert.strictEqual(g.partial(), true);
  assert.strictEqual(g.final(), true);
});

test('Clear mid-phrase also hides a final that arrives with no further partials', () => {
  const g = createPhraseGate();
  g.partial();
  g.clear();
  assert.strictEqual(g.final(), false);
  assert.strictEqual(g.final(), true);
});

test('Clear between phrases does not hide the next phrase', () => {
  const g = createPhraseGate();
  g.partial();
  g.final();
  g.clear();
  assert.strictEqual(g.partial(), true);
  assert.strictEqual(g.final(), true);
});

test('Clear before any speech does not hide the first phrase', () => {
  const g = createPhraseGate();
  g.clear();
  assert.strictEqual(g.partial(), true);
  assert.strictEqual(g.final(), true);
});

test('a second Clear during the skipped phrase keeps skipping only that phrase', () => {
  const g = createPhraseGate();
  g.partial();
  g.clear();
  g.partial();
  g.clear();
  assert.strictEqual(g.partial(), false);
  assert.strictEqual(g.final(), false);
  assert.strictEqual(g.partial(), true);
});
