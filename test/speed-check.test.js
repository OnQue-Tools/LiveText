'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { measureSpeed } = require('../ai/speed-check');

test('ratio is processing time over audio time', () => {
  // 20 s of samples at 16 kHz -> 200 pushAudio calls of 100 ms; the fake clock advances 25 ms per call
  let clock = 0n;
  let pushes = 0;
  let finished = 0;
  const engine = {
    pushAudio(samples, rate) {
      assert.equal(samples.length, 1600);
      assert.equal(rate, 16000);
      pushes++;
      clock += 25000000n;
    },
    finish() { finished++; },
    close() {},
  };
  const ratio = measureSpeed({ makeEngine: () => engine, samples: new Float32Array(320000), sampleRate: 16000, now: () => clock });
  assert.equal(pushes, 200);
  assert.equal(finished, 1);
  assert.ok(Math.abs(ratio - 0.25) < 1e-9);
});

test('model load time is not measured', () => {
  let clock = 0n;
  const engine = { pushAudio() {}, finish() {}, close() {} };
  const ratio = measureSpeed({
    makeEngine: () => { clock += 9000000000n; return engine; },
    samples: new Float32Array(16000), sampleRate: 16000, now: () => clock,
  });
  assert.equal(ratio, 0);
});
