'use strict';
// AI captions on air: the AI HIDDEN clock, and the gate that keeps the phrase in progress off
// screen after Clear. Pure. UMD: module.exports in Node, globalThis.LtOnAir in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtOnAir = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Elapsed time as m:ss (0:42, 12:05); minutes keep counting past an hour.
  function formatElapsed(ms) {
    const s = Math.max(0, Math.floor(Number(ms) / 1000) || 0);
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  }

  // Clear wipes the screen and captions continue from the next phrase. The phrase in progress
  // at Clear would come back with its next partial, so its partials and its final are held
  // off screen (the caller still logs that final). partial() and final() say whether to show.
  function createPhraseGate() {
    let open = false;     // a partial arrived since the last final
    let skipping = false;
    return {
      clear() { skipping = open; },
      partial() { open = true; return !skipping; },
      final() {
        const show = !skipping;
        open = false;
        skipping = false;
        return show;
      },
    };
  }

  return { formatElapsed, createPhraseGate };
});
