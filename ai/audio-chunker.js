'use strict';
// Audio chunker: averages all channels to mono and emits fixed-size chunks with their peak.
// Pure: no DOM, no Electron. UMD: module.exports in Node, globalThis.LtAudioChunker otherwise
// (classic script and AudioWorkletGlobalScope).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtAudioChunker = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function createChunker(opts) {
    const sampleRate = opts.sampleRate;
    const chunkMs = opts.chunkMs == null ? 100 : opts.chunkMs;
    const size = Math.round((sampleRate * chunkMs) / 1000);
    let buf = new Float32Array(size);
    let filled = 0;

    function emit(out) {
      let peak = 0;
      for (let i = 0; i < size; i++) {
        const a = Math.abs(buf[i]);
        if (a > peak) peak = a;
      }
      out.push({ samples: buf, peak });
      buf = new Float32Array(size);
      filled = 0;
    }

    function push(channels) {
      const out = [];
      if (!channels || !channels.length) return out;
      const n = channels[0].length;
      const count = channels.length;
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let c = 0; c < count; c++) sum += channels[c][i];
        buf[filled++] = sum / count;
        if (filled === size) emit(out);
      }
      return out;
    }

    return { push };
  }

  return { createChunker };
});
