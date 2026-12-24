'use strict';
// MIDI pitch fader: a CC value (0-127) to the prompter speed (-10 to +10). The scale's centre
// (63.5) is not a CC value, and cheap faders rest at 62 or 65 or jitter by 1, so 61 to 66 are a
// dead zone that gives exactly 0: a centred fader stops the scroll, and voice follow resumes.
// Every other value maps as before.
// UMD: module.exports in Node, globalThis.LtMidiPitch in the browser (loaded before control.js).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtMidiPitch = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function ccToPitch(value) {
    if (value >= 61 && value <= 66) return 0;
    return ((value / 127) * 20) - 10;
  }
  return { ccToPitch };
});
