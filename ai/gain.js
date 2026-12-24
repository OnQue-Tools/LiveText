'use strict';
// Automatic volume levelling for the offline engines. Some speech models return
// blank captions on quiet input, so audio passes through this gain stage first.
// Gain only ever rises above 1 while real speech is being heard; pauses and steady
// room noise hold the level, and loud audio is never touched.

const DEFAULTS = {
  targetPeak: 0.3,
  maxGain: 60,
  releaseSec: 1.5,
  speechRatio: 3,
  windowRatio: 0.05,
  minRms: 0.0001,
  noiseWindowSec: 3,
  attackDbPerSec: 30, // gain rises at most this fast, so a soft lead-in or breath is not blown up 25x
};

const SILENCE_RMS = 1e-6;
const MIN_NON_SILENT_BLOCKS = 3;

function createGain(options = {}) {
  const cfg = { ...DEFAULTS, ...options };
  const sampleRate = cfg.sampleRate > 0 ? cfg.sampleRate : 16000;

  let envelope = 0;        // 0 = no envelope yet
  let current = 1;         // gain applied at the end of the last block
  let nonSilent = 0;
  let clock = 0;           // seconds of audio seen
  let history = [];        // { t, rms } of recent non-silent blocks

  function reset() {
    envelope = 0;
    current = 1;
    nonSilent = 0;
    clock = 0;
    history = [];
  }

  function process(samples) {
    const n = samples ? samples.length : 0;
    const out = new Float32Array(n);
    if (n === 0) return out;

    let pk = 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const v = samples[i];
      const a = v < 0 ? -v : v;
      if (a > pk) pk = a;
      sum += v * v;
    }
    const rms = Math.sqrt(sum / n);
    const dt = n / sampleRate;
    clock += dt;

    if (rms >= SILENCE_RMS) {
      nonSilent++;
      history.push({ t: clock, rms });
    }
    const cutoff = clock - cfg.noiseWindowSec;
    while (history.length && history[0].t < cutoff) history.shift();

    let isSpeech = false;
    if (rms >= SILENCE_RMS && nonSilent >= MIN_NON_SILENT_BLOCKS) {
      let noise = Infinity;
      for (const h of history) if (h.rms < noise) noise = h.rms;
      isSpeech = rms >= Math.max(cfg.minRms, cfg.speechRatio * noise);
      if (isSpeech && envelope > 0 && pk < envelope * cfg.windowRatio) isSpeech = false;
    }

    if (isSpeech) {
      if (envelope === 0 || pk > envelope) {
        envelope = pk;
      } else {
        envelope += (pk - envelope) * (1 - Math.exp(-dt / cfg.releaseSec));
      }
    }

    let target = 1;
    if (envelope > 0) {
      target = Math.min(Math.max(cfg.targetPeak / envelope, 1), cfg.maxGain);
    }
    // Never amplify a block into clipping, whatever the held envelope says.
    if (pk > 0) target = Math.min(target, Math.max(1, 1 / pk));

    // Limit how fast the gain may rise; decreases stay immediate.
    if (target > current) target = Math.min(target, current * Math.pow(10, (cfg.attackDbPerSec * dt) / 20));
    const start = target < current ? target : current; // decrease applies at once
    for (let i = 0; i < n; i++) {
      const gain = target > start ? start + (target - start) * ((i + 1) / n) : start;
      const y = samples[i] * gain;
      out[i] = y > 1 ? 1 : y < -1 ? -1 : y;
    }
    current = target;
    return out;
  }

  return { process, reset, gain: () => current };
}

module.exports = { createGain, DEFAULTS };
