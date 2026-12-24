'use strict';
// Sentence case for engines that return ALL CAPS text. UMD: module.exports in Node,
// globalThis.LtTextCase in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtTextCase = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function lower(s, language) {
    try { return s.toLocaleLowerCase(language); } catch (e) { return s.toLowerCase(); }
  }
  function upper(s, language) {
    try { return s.toLocaleUpperCase(language); } catch (e) { return s.toUpperCase(); }
  }

  function sentenceCase(text, language) {
    let t = lower(String(text == null ? '' : text), language);
    t = t.replace(/\p{L}/u, (c) => upper(c, language));
    if (language === 'en') t = t.replace(/\bi\b/g, 'I');
    return t;
  }

  return { sentenceCase };
});
