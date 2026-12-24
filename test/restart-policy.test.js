'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createRestartPolicy } = require('../ai/restart-policy');

test('crashes at 0 s and 10 s restart, the 3rd within 60 s gives up', () => {
  const p = createRestartPolicy({});
  assert.strictEqual(p.onCrash(0), 'restart');
  assert.strictEqual(p.onCrash(10000), 'restart');
  assert.strictEqual(p.onCrash(20000), 'give-up');
});

test('crashes spread over > 60 s keep restarting', () => {
  const p = createRestartPolicy({});
  for (let i = 0; i < 6; i++) assert.strictEqual(p.onCrash(i * 61000), 'restart');
});

test('reset clears the history after give-up', () => {
  const p = createRestartPolicy({});
  p.onCrash(0); p.onCrash(1000);
  assert.strictEqual(p.onCrash(2000), 'give-up');
  p.reset();
  assert.strictEqual(p.onCrash(3000), 'restart');
});
