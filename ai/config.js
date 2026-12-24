'use strict';
// Shared AI-captions settings. UMD: module.exports in Node, globalThis.LtAiConfig in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtAiConfig = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  return {
    // 'replace' = names box holds heard -> shown corrections. sherpa-onnx hotwords
    // ('boost') did not fix the names at scores 1.5, 2.0 or 3.0 (Task 2 gate, 2026-11-14).
    NAMES_MODE: 'replace',
    // Unused while NAMES_MODE is 'replace'; kept for reference.
    HOTWORDS_SCORE: 1.5,
  };
});
