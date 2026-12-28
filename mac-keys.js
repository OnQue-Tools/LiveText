'use strict';
// Keyboard shortcuts on a Mac: Cmd does what Ctrl does on Windows (Ctrl still works too), a letter
// or digit pressed with Option is read by the physical key (Option types special characters there:
// Option+1 is ¡), and shortcut labels say ⌘ and ⌥ instead of Ctrl and Alt. Nothing changes elsewhere.
// UMD: module.exports in Node, globalThis.LtMacKeys in the browser (loaded before the page scripts;
// in a page it relabels the shortcuts once the page has loaded).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtMacKeys = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const WORDS = /\b(Ctrl|Alt)\b/;

  function isMacPlatform(platform) { return /^Mac/.test(String(platform || '')); }
  const IS_MAC = typeof window !== 'undefined' && typeof navigator !== 'undefined' && isMacPlatform(navigator.platform);

  // The "Ctrl" of a shortcut: Ctrl anywhere, or Cmd on a Mac.
  function modKey(e, mac = IS_MAC) { return !!(e.ctrlKey || (mac && e.metaKey)); }

  // The key a shortcut means.
  function shortcutKey(e, mac = IS_MAC) {
    if (mac && e.altKey && /^(Key[A-Z]|Digit[0-9])$/.test(e.code || '')) return e.code.slice(-1);
    return e.key;
  }

  function label(s, mac = IS_MAC) {
    return mac ? String(s).replace(/\bCtrl\b/g, '⌘').replace(/\bAlt\b/g, '⌥') : s;
  }

  // Shortcut wording in titles and text, skipping anything the user types into.
  function relabel(doc, mac = IS_MAC) {
    if (!mac || !doc || !doc.body) return;
    (function walk(node) {
      if (node.nodeType === 3) {
        if (WORDS.test(node.nodeValue)) node.nodeValue = label(node.nodeValue, true);
        return;
      }
      if (node.nodeType !== 1) return;
      if (/^(SCRIPT|STYLE|TEXTAREA|INPUT)$/.test(node.tagName)) return;
      if (node.getAttribute('contenteditable') !== null) return;
      const title = node.getAttribute('title');
      if (title && WORDS.test(title)) node.setAttribute('title', label(title, true));
      for (const child of Array.from(node.childNodes)) walk(child);
    })(doc.body);
  }

  if (IS_MAC && typeof document !== 'undefined') {
    document.addEventListener('DOMContentLoaded', () => relabel(document));
  }

  return { IS_MAC, isMacPlatform, modKey, shortcutKey, label, relabel };
});
