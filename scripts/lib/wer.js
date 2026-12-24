'use strict';

function normalizeHebrew(text) {
  return String(text)
    .replace(/[\u0591-\u05C7]/g, '')
    .replace(/[.,?!:;"'\u05F4\u05F3()[\]\-\u2013\u2014\u2026]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

function editDistance(a, b) {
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

function wordErrorRate(ref, hyp) {
  const r = normalizeHebrew(ref);
  const errors = editDistance(r, normalizeHebrew(hyp));
  return { errors, words: r.length, wer: r.length ? errors / r.length : 0 };
}

module.exports = { normalizeHebrew, wordErrorRate };
