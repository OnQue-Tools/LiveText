'use strict';
// Word (or character) alignment by edit distance. Returns ops in order:
// { op: 'eq'|'sub'|'del'|'ins', r, h } where r indexes ref and h indexes hyp (null when absent).
function align(ref, hyp) {
  const n = ref.length;
  const m = hyp.length;
  const w = m + 1;
  const d = new Uint32Array((n + 1) * w);
  for (let j = 0; j <= m; j++) d[j] = j;
  for (let i = 1; i <= n; i++) {
    d[i * w] = i;
    for (let j = 1; j <= m; j++) {
      const sub = d[(i - 1) * w + j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1);
      const del = d[(i - 1) * w + j] + 1;
      const ins = d[i * w + j - 1] + 1;
      d[i * w + j] = Math.min(sub, del, ins);
    }
  }
  const ops = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    const cur = d[i * w + j];
    if (i > 0 && j > 0 && cur === d[(i - 1) * w + j - 1] + (ref[i - 1] === hyp[j - 1] ? 0 : 1)) {
      ops.push({ op: ref[i - 1] === hyp[j - 1] ? 'eq' : 'sub', r: i - 1, h: j - 1 });
      i--; j--;
    } else if (i > 0 && cur === d[(i - 1) * w + j] + 1) {
      ops.push({ op: 'del', r: i - 1, h: null });
      i--;
    } else {
      ops.push({ op: 'ins', r: null, h: j - 1 });
      j--;
    }
  }
  return ops.reverse();
}

module.exports = { align };
