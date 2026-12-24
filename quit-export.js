'use strict';
// What "Export Word & Quit" writes. After AI captions that is the whole session log: the editor
// holds only the last 50 caption lines, and quitting ends the log. Text that is only in the editor
// (corrected or typed after the captions, or a prompter script) follows the log.
// UMD: module.exports in Node, globalThis.LtQuitExport in the browser (loaded before control.js).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtQuitExport = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CAPTIONS_START = /^\[[\d:]+\] \(AI: /;
  const squash = (s) => s.replace(/\s+/g, ''); // the editor wraps the phrases its own way

  // log: "[HH:MM:SS] text" entries; phrase: what is being said right now, not logged yet; text: the editor's.
  function wordText({ log, phrase = '', text }) {
    const said = log.filter((entry) => !CAPTIONS_START.test(entry));
    if (said.length === log.length || (!said.length && !phrase)) return text;
    const heard = squash(said.map((entry) => entry.replace(/^\[[\d:]+\] (\(hidden\) )?/, '')).join('') + phrase);
    const lines = phrase ? [...log, phrase] : log.slice();
    if (!heard.includes(squash(text))) lines.push('', text);
    return lines.join('\n');
  }
  return { wordText };
});
