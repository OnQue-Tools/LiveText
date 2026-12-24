'use strict';
// Script words for voice follow: the control and output windows split the script into the same
// numbered words, and speech is matched against them. UMD: module.exports in Node,
// globalThis.LtFollowWords in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtFollowWords = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Hebrew one-letter prefixes: ve, ha, be, le, me, she, ke.
  const PREFIXES = 'והבלמשכ';
  const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
  const BLOCKS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI']);
  const segmenter = new Intl.Segmenter('en', { granularity: 'word' });

  // Marks (nikud, accents), punctuation, symbols and format characters (RLM, LRM, ZWJ, soft
  // hyphen: scripts pasted from Word or the web carry them) are dropped.
  function normalize(word) {
    return String(word).normalize('NFKD')
      .replace(/[\p{M}\p{P}\p{S}\p{Cf}]/gu, '')
      .replace(/[ךםןףץ]/g, (c) => FINALS[c])
      .toLowerCase();
  }

  function tokenize(text) {
    const out = [];
    for (const seg of segmenter.segment(text)) {
      if (!seg.isWordLike) continue;
      const norm = normalize(seg.segment);
      if (norm) out.push({ norm, start: seg.index, end: seg.index + seg.segment.length });
    }
    return out;
  }

  function levenshtein(a, b) {
    let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  function similarity(a, b) {
    if (a === b) return 1;
    if (a.length < 3 || b.length < 3) return 0;
    if ((PREFIXES.includes(a[0]) && a.slice(1) === b) || (PREFIXES.includes(b[0]) && b.slice(1) === a)) return 0.85;
    const s = 1 - levenshtein(a, b) / Math.max(a.length, b.length);
    return s >= 0.75 ? s : 0;
  }

  // Text between two separators is one run; a word may span several text nodes inside a run.
  function domWords(rootNode) {
    const words = [];
    let pieces = [];
    let runText = '';
    const flush = () => {
      for (const t of tokenize(runText)) {
        const ranges = [];
        let at = 0;
        for (const p of pieces) {
          const lo = Math.max(t.start, at);
          const hi = Math.min(t.end, at + p.len);
          if (lo < hi) ranges.push({ node: p.node, start: lo - at, end: hi - at });
          at += p.len;
        }
        words.push({ norm: t.norm, ranges });
      }
      pieces = [];
      runText = '';
    };
    const walk = (node) => {
      if (node.nodeType === 3) {
        const v = node.nodeValue || '';
        pieces.push({ node, len: v.length });
        runText += v;
        return;
      }
      if (node.nodeType !== 1) return;
      if (String(node.className || '').includes('livetext-marker')) return;
      if (node.nodeName === 'BR') { flush(); return; }
      const block = BLOCKS.has(node.nodeName);
      if (block) flush();
      for (const child of node.childNodes) walk(child);
      if (block) flush();
    };
    walk(rootNode);
    flush();
    return words;
  }

  return { normalize, tokenize, similarity, domWords, PREFIXES };
});
