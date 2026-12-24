'use strict';
// Voice follow, output side: pure layout and motion maths. The output measures where each script
// word sits, then glides the prompter to the word the presenter is at. No DOM here. UMD:
// module.exports in Node, globalThis.LtFollowMotion in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtFollowMotion = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // boxes: one { top, height } per word, in document order. A word joins the current line when
  // its top is within half a line height of the line's top.
  function buildLayout(boxes) {
    const lines = [];
    const lineOf = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const cur = lines[lines.length - 1];
      if (cur && Math.abs(b.top - cur.top) < cur.height / 2) {
        cur.last = i;
      } else {
        lines.push({ top: b.top, height: b.height, first: i, last: i });
      }
      lineOf.push(lines.length - 1);
    }
    return { lines, lineOf, count: boxes.length };
  }

  // Scroll offset that puts the word on the reading line.
  function targetFor(layout, word, readingY) {
    const line = layout.lines[layout.lineOf[word]];
    if (!line) return 0;
    const n = line.last - line.first + 1;
    const k = word - line.first;
    return Math.max(0, line.top + line.height * k / n - readingY);
  }

  // The word at vertical position y (layout space), or null when there are no words. EPS absorbs
  // float rounding, so the word at a word's target (targetFor) is that word, not the one before.
  const EPS = 1e-6;
  function wordAt(layout, y) {
    const lines = layout.lines;
    if (!lines.length) return null;
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].top <= y + EPS) idx = i; else break;
    }
    const line = lines[idx];
    const n = line.last - line.first + 1;
    const frac = line.height > 0 ? (y - line.top) / line.height : 0;
    const w = line.first + Math.floor(frac * n + EPS);
    return Math.min(line.last, Math.max(line.first, w));
  }

  // Where to glide for the followed word, from the current offset. A word already at the reading
  // line holds where it is: its target is the start of its slot, so gliding there would pull the
  // script back (Follow on, or a re-anchor, sends the word at the reading line).
  function followTarget(layout, word, offset, readingY) {
    const target = targetFor(layout, word, readingY);
    if (target < offset && wordAt(layout, offset + readingY) === word) return offset;
    return target;
  }

  function glide(offset, target, dt, viewportH) {
    const d = target - offset;
    if (Math.abs(d) < 0.5) return target;
    const tau = Math.abs(d) > viewportH ? 0.15 : 0.35;
    return offset + d * (1 - Math.exp(-dt / tau));
  }

  // Follow targets sent from a stale manual-move count are ignored; turning follow off always works.
  function acceptFollow(msg, manualSeq) {
    if (msg.on === false) return true;
    return msg.seq === manualSeq;
  }

  // When the output may measure its word layout, which costs a rect per word on the frame thread.
  // Only while a voice-follow run has armed it, so typed prompter mode pays nothing. An HTML or
  // zoom change (typing, a zoom drag) rebuilds once things have been unchanged for settleMs;
  // a resize or a font load rebuilds on the next frame. now: ms on one clock (performance.now()).
  function createLayoutGate({ settleMs = 250 } = {}) {
    let armed = false;
    let dirty = true;
    let due = 0;
    return {
      arm(on, now) {
        on = !!on;
        if (on && !armed) { dirty = true; due = now; }
        armed = on;
      },
      later(now) { dirty = true; due = now + settleMs; },
      soon(now) { dirty = true; due = Math.min(due, now); },
      ready(now) { return armed && dirty && now >= due; },
      built() { dirty = false; },
      isArmed: () => armed,
    };
  }

  return { buildLayout, targetFor, wordAt, followTarget, glide, acceptFollow, createLayoutGate };
});
