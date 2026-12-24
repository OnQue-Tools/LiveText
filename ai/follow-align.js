'use strict';
// Voice follow aligner: matches recognized speech to the script's words and decides where the
// presenter is, or holds. A false jump on air is worse than holding, so only clear matches move
// the cursor. UMD: module.exports in Node, globalThis.LtFollowAlign in the browser (where
// follow-words.js loads first).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./follow-words'));
  else root.LtFollowAlign = factory(root.LtFollowWords);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Words) {
  const DEFAULTS = { tail: 8, back: 40, ahead: 300, nearMax: 12, nearStrong: 2, farStrong: 4, reviseMin: -3, strongLen: 3 };
  const EPS = 1e-9;

  function createAligner(scriptNorms, opts) {
    const cfg = Object.assign({}, DEFAULTS, opts);
    const script = scriptNorms || [];
    const last = script.length - 1;
    let pos = last < 0 ? null : 0;
    let finals = []; // words of recent finals
    let partial = []; // words of the current partial
    let barrier = 0; // leading words of the phrase in flight that were heard before the last anchor

    const words = (text) => Words.tokenize(String(text || '')).map((t) => t.norm);
    const clamp = (n) => Math.max(0, Math.min(last, Math.trunc(n)));

    // Local alignment of the query against script[lo..hi]. Returns, per script word, its best
    // alignment that ends in a match: { score, strong } (or null).
    function align(query, lo, hi) {
      const n = hi - lo + 1;
      const best = new Array(n).fill(null);
      let prev = Array.from({ length: n + 1 }, () => ({ s: 0, k: 0 }));
      for (let i = 1; i <= query.length; i++) {
        const cur = [{ s: 0, k: 0 }];
        for (let j = 1; j <= n; j++) {
          const word = script[lo + j - 1];
          const sim = Words.similarity(query[i - 1], word);
          const matched = sim > 0;
          const d = prev[j - 1];
          let s = d.s + (matched ? 2 * sim : -1);
          let k = d.k + (matched && [...word].length >= cfg.strongLen ? 1 : 0);
          const take = (c) => {
            if (c.s > s + EPS || (Math.abs(c.s - s) <= EPS && c.k > k)) { s = c.s; k = c.k; }
          };
          take({ s: prev[j].s - 1, k: prev[j].k });
          take({ s: cur[j - 1].s - 1, k: cur[j - 1].k });
          const fromMatch = matched && s === d.s + 2 * sim && s > 0;
          if (s <= 0) { s = 0; k = 0; }
          cur[j] = { s, k };
          if (fromMatch) {
            const b = best[j - 1];
            if (!b || s > b.score + EPS || (Math.abs(s - b.score) <= EPS && k > b.strong)) best[j - 1] = { score: s, strong: k };
          }
        }
        prev = cur;
      }
      return best;
    }

    function hear(text, isFinal) {
      if (pos === null) return { word: null, kind: 'hold' };
      // Partials and the final repeat the whole phrase: skip the words heard before an anchor.
      const w = words(text).slice(barrier);
      if (isFinal) { finals = finals.concat(w).slice(-cfg.tail); partial = []; barrier = 0; }
      else partial = w;
      const query = finals.concat(partial).slice(-cfg.tail);
      const hold = { word: pos, kind: 'hold' };
      if (!query.length) return hold;

      const lo = Math.max(0, pos - cfg.back);
      const hi = Math.min(last, pos + cfg.ahead);
      const ends = align(query, lo, hi);
      let top = 0;
      for (const e of ends) if (e && e.score > top) top = e.score;
      if (top <= 0) return hold;

      // Only the best-scoring alignments compete (equal copies of a repeated passage tie);
      // among those that qualify the nearest to the cursor wins, forward on a tie.
      let pick = null;
      ends.forEach((e, idx) => {
        if (!e || e.score < top - EPS) return;
        const word = lo + idx;
        const d = word - pos;
        let kind;
        if (d >= 0) kind = d <= cfg.nearMax ? (e.strong >= cfg.nearStrong ? 'follow' : null) : (e.strong >= cfg.farStrong ? 'jump' : null);
        else kind = d >= cfg.reviseMin ? (e.strong >= cfg.nearStrong ? 'follow' : null) : (e.strong >= cfg.farStrong ? 'back' : null);
        if (!kind) return;
        if (!pick || Math.abs(d) < Math.abs(pick.d) || (Math.abs(d) === Math.abs(pick.d) && d > pick.d)) pick = { word, d, kind };
      });
      if (!pick) return hold;
      pos = pick.word;
      return { word: pos, kind: pick.kind };
    }

    // A manual move: the cursor goes to word and the recent words are dropped. barrier: how many
    // words the phrase in flight already has (its latest partial; 0 after a final). Its later
    // partials and its final skip that many leading words, so speech from before the move can't
    // drag the script back.
    function anchor(word, barrier0) {
      if (pos === null) return;
      pos = clamp(word);
      finals = [];
      partial = [];
      barrier = Math.max(0, Math.trunc(barrier0) || 0);
    }

    // Speech heard while nothing may move (paused or follow off): nothing is matched, but a final
    // still ends the phrase in flight, so the next phrase is matched whole.
    function note(text, isFinal) {
      if (isFinal) barrier = 0;
    }

    return { hear, anchor, note, position: () => pos };
  }

  return { createAligner, DEFAULTS };
});
