'use strict';
// The microphone on a Mac: macOS asks the operator once whether LiveText may use it. When the
// answer is no, the audio input cannot be opened, and the AI tab says what that switches off and
// where to allow it. The rest of LiveText does not use the microphone.
// Pure. UMD: module.exports in Node, globalThis.LtMicAccess in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtMicAccess = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const WHERE = 'System Settings > Privacy & Security > Microphone';

  // LiveText's own permission policy (main-ai.js) always lets the control window record audio,
  // so on a Mac a NotAllowedError from getUserMedia is macOS saying no.
  function refusedByMac(err, platform) {
    return /^Mac/.test(String(platform || '')) && !!err && err.name === 'NotAllowedError';
  }

  function refusalMessage() {
    return {
      he: 'macOS חוסם את המיקרופון, ולכן כתוביות AI ומעקב קולי לא יכולים להאזין. '
        + 'אשרו את LiveText ב-' + WHERE + ' והפעילו את LiveText מחדש. '
        + 'שאר LiveText עובד גם בלי זה.',
      en: 'macOS is blocking the microphone, so AI captions and voice follow cannot listen. '
        + 'Allow LiveText in ' + WHERE + ', then restart LiveText. '
        + 'The rest of LiveText works without it.',
      tone: 'error',
      why: ['אין גישה למיקרופון', 'no microphone access'], // the toolbar badge, after AI STOPPED
    };
  }

  return { refusedByMac, refusalMessage };
});
