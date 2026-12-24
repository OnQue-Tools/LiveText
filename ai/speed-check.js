'use strict';
// Speed check: how long the offline engine takes to process a clip, relative to the clip's length.
// Runs in the engine utility process; the models service in main turns the ratio into a label.

const CHUNK_SECONDS = 0.1;

// Pushes the clip in 100 ms chunks as fast as possible, then finishes, and returns
// processing time / audio time. Model loading (makeEngine) is not timed. `now` returns nanoseconds.
function measureSpeed({ makeEngine, samples, sampleRate, now = () => process.hrtime.bigint() }) {
  const engine = makeEngine();
  const chunk = Math.round(sampleRate * CHUNK_SECONDS);
  try {
    const start = now();
    for (let i = 0; i < samples.length; i += chunk) {
      engine.pushAudio(samples.subarray(i, Math.min(i + chunk, samples.length)), sampleRate);
    }
    engine.finish();
    const elapsedSec = Number(now() - start) / 1e9;
    return elapsedSec / (samples.length / sampleRate);
  } finally {
    if (engine.close) engine.close();
  }
}

module.exports = { measureSpeed };
