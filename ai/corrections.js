'use strict';
// Corrections box parser: one "heard → shown" pair per line ("←", "->" and "=>" also work).
// "heard" always comes first in logical order. In RTL text "←" points from heard to shown,
// while "→" (not bidi-mirrored) appears to point back at heard.
// Pure. UMD: module.exports in Node, globalThis.LtCorrections in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtCorrections = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const SEPARATOR = /→|←|->|=>/;

  // Same whitespace rule as LtComposer.cleanSegment, so "heard" matches engine text.
  function normalise(s) {
    return s.replace(/\s+/g, ' ').trim();
  }

  // Lines without a separator or with an empty "heard" are ignored; an empty "shown" deletes.
  function parseCorrections(text) {
    const pairs = [];
    for (const line of String(text == null ? '' : text).split(/\r?\n/)) {
      const m = SEPARATOR.exec(line);
      if (!m) continue;
      const heard = normalise(line.slice(0, m.index));
      if (!heard) continue;
      pairs.push({ heard, shown: normalise(line.slice(m.index + m[0].length)) });
    }
    return pairs;
  }

  return { parseCorrections };
});
