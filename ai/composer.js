'use strict';
// Caption composer: turns engine partial/final phrases into wrapped caption lines.
// Pure: no DOM, no Electron. UMD: module.exports in Node, globalThis.LtComposer in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtComposer = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // Corrections match whole words only (R15). Up to two Hebrew prefix letters in front of
  // "heard" (ו ה ב כ ל מ ש: "and", "the", "in", ...) are kept and the word is still corrected.
  // rules = { hebrewPrefixes = true, wholeWord = true }. Matching ignores case and the typed form is shown.
  function cleanSegment(text, replacements, rules) {
    const hebrewPrefixes = !rules || rules.hebrewPrefixes !== false;
    const wholeWord = !rules || rules.wholeWord !== false;
    let t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    const pairs = (replacements || []).filter((r) => r && r.heard);
    if (pairs.length && t) {
      pairs.sort((a, b) => b.heard.length - a.heard.length);
      // The combined regex decides what matches; each pair's anchored regex (same flags) picks the shown form.
      const entries = pairs.map((r) => ({ re: new RegExp('^' + escapeRegExp(r.heard) + '$', 'iu'), shown: r.shown }));
      const heard = pairs.map((r) => escapeRegExp(r.heard)).join('|');
      const before = wholeWord ? '(?<![\\p{L}\\p{M}\\p{N}])' : '';
      const after = wholeWord ? '(?![\\p{L}\\p{M}\\p{N}])' : '';
      const prefix = hebrewPrefixes ? '([ובהכלמש]{0,2})' : '()';
      const re = new RegExp(before + prefix + '(' + heard + ')' + after, 'giu');
      t = t.replace(re, (m, pre, word) => {
        const hit = entries.find((e) => e.re.test(word));
        return pre + (hit ? hit.shown : word);
      }).replace(/\s+/g, ' ').trim();
    }
    return /[\p{L}\p{N}]/u.test(t) ? t : '';
  }

  const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  function linesToHtml(lines) {
    return (lines || [])
      .map((l) => '<div>' + String(l).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]) + '</div>')
      .join('');
  }

  let segmenter = null;
  function graphemes() {
    return segmenter || (segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' }));
  }

  // Greedy word wrap; a word wider than the limit gets a line to itself.
  // With charMode, breaks fall between grapheme clusters (languages written without spaces).
  function wrap(text, measure, limit, charMode) {
    const out = [];
    if (charMode) {
      let line = '';
      for (const { segment: ch } of graphemes().segment(text)) {
        if (line && measure(line + ch) > limit) { out.push(line); line = ch; }
        else line += ch;
      }
      if (line) out.push(line);
      return out;
    }
    let cur = '';
    for (const w of text.split(' ')) {
      if (!w) continue;
      if (!cur) cur = w;
      else if (measure(cur + ' ' + w) <= limit) cur += ' ' + w;
      else { out.push(cur); cur = w; }
    }
    if (cur) out.push(cur);
    return out;
  }

  function createComposer(opts) {
    const measure = opts.measure;
    const maxWidth = opts.maxWidth;
    const historyLines = opts.historyLines || 50;
    const newLineAfterPause = opts.newLineAfterPause == null ? 2.0 : opts.newLineAfterPause;
    const replacements = opts.replacements || [];
    const rules = opts.rules || {};
    const charWrap = !!rules.charWrap;
    const joiner = charWrap ? '' : ' ';

    let paras = [];      // committed paragraph texts
    let tail = null;     // open phrase: { text, newPara } or null

    function view() {
      const v = paras.slice();
      if (tail) {
        if (tail.newPara || !v.length) v.push(tail.text);
        else v[v.length - 1] += joiner + tail.text;
      }
      return v;
    }

    function lines() {
      const limit = maxWidth();
      const all = [];
      for (const p of view()) for (const l of wrap(p, measure, limit, charWrap)) all.push(l);
      return all.length > historyLines ? all.slice(all.length - historyLines) : all;
    }

    // Drop paragraphs, and leading lines of the oldest kept one, that can no longer be visible.
    function prune() {
      const limit = maxWidth();
      let count = 0;
      for (let i = paras.length - 1; i >= 0; i--) {
        const ls = wrap(paras[i], measure, limit, charWrap);
        if (count + ls.length >= historyLines) {
          paras = paras.slice(i);
          paras[0] = ls.slice(ls.length - (historyLines - count)).join(joiner);
          return;
        }
        count += ls.length;
      }
    }

    function open(pauseBefore) {
      const hasContent = paras.length > 0;
      return { text: '', newPara: hasContent && pauseBefore >= newLineAfterPause };
    }

    return {
      partial(text, pauseBefore) {
        const t = cleanSegment(text, replacements, rules);
        if (!t) return false;
        const before = lines().join('\n');
        if (!tail) tail = open(pauseBefore);
        tail.text = t;
        return lines().join('\n') !== before;
      },
      final(text, pauseBefore) {
        const t = cleanSegment(text, replacements, rules);
        if (!t) { tail = null; return null; }
        if (!tail) tail = open(pauseBefore);
        tail.text = t;
        if (tail.newPara || !paras.length) paras.push(t);
        else paras[paras.length - 1] += joiner + t;
        tail = null;
        prune();
        return t;
      },
      clear() { paras = []; tail = null; },
      openPhrase() { return tail ? tail.text : ''; },
      lines,
      // Total characters of retained paragraph text (used to verify history is bounded).
      size() { return view().reduce((n, p) => n + p.length, 0); },
    };
  }

  return { createComposer, cleanSegment, linesToHtml };
});
