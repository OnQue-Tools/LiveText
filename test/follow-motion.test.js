const test = require('node:test');
const assert = require('node:assert');
const M = require('../ai/follow-motion');

const boxes = [0, 0, 0, 10, 10].map((top) => ({ top, height: 10 }));
const L = M.buildLayout(boxes);

test('layout groups words into lines', () => {
  assert.deepStrictEqual(L.lines, [{ top: 0, height: 10, first: 0, last: 2 }, { top: 10, height: 10, first: 3, last: 4 }]);
  assert.deepStrictEqual(L.lineOf, [0, 0, 0, 1, 1]);
  assert.strictEqual(L.count, 5);
});

test('target moves across a line', () => {
  assert.ok(Math.abs(M.targetFor(L, 1, 0) - 10 / 3) < 1e-9);
  assert.strictEqual(M.targetFor(L, 3, 0), 10);
  assert.strictEqual(M.targetFor(L, 4, 5), 10);
  assert.strictEqual(M.targetFor(L, 0, 5), 0);
});

test('word at the reading line', () => {
  assert.strictEqual(M.wordAt(L, 3.4), 1);
  assert.strictEqual(M.wordAt(L, 15), 4);
  assert.strictEqual(M.wordAt(L, 1000), 4);
  assert.strictEqual(M.wordAt(M.buildLayout([]), 5), null);
});

test('the word at a word\'s target is that word', () => {
  // Lines of 1 to 14 words at prompter-like heights; reading lines at a third of a few windows.
  let misses = 0;
  let checks = 0;
  for (const height of [61.97916666666667, 54.4, 40, 33.333333333333336, 98.13]) {
    for (let n = 1; n <= 14; n++) {
      const boxes = [];
      for (let line = 0; line < 30; line++) for (let i = 0; i < n; i++) boxes.push({ top: 13.7 + line * height, height });
      const L2 = M.buildLayout(boxes);
      for (const readingY of [0, 360, 1080 / 3 / 1.37, 2160 / 3 / 2.9]) {
        for (let k = 0; k < boxes.length; k++) {
          const target = M.targetFor(L2, k, readingY);
          if (target <= 0) continue; // clamped at the top of the script
          checks++;
          if (M.wordAt(L2, target + readingY) !== k) misses++;
        }
      }
    }
  }
  assert.ok(checks > 10000, 'checks ' + checks);
  assert.strictEqual(misses, 0, `${misses} of ${checks} round trips missed`);
});

test('a word already at the reading line holds where it is, it is not pulled back', () => {
  // Word 1's slot on line 0 is 3.33 to 6.67. The offset 4 already has word 1 at the reading line.
  assert.strictEqual(M.followTarget(L, 1, 4, 0), 4);
  assert.strictEqual(M.followTarget(L, 1, 3.4, 0), 3.4);
  // Other words still glide there, back (a revised partial) or forward.
  assert.ok(Math.abs(M.followTarget(L, 0, 4, 0) - 0) < 1e-9);
  assert.ok(Math.abs(M.followTarget(L, 2, 4, 0) - 20 / 3) < 1e-9);
  assert.strictEqual(M.followTarget(L, 3, 4, 0), 10);
  // Behind its slot, the word glides forward to it as before.
  assert.ok(Math.abs(M.followTarget(L, 1, 1, 0) - 10 / 3) < 1e-9);
  // With a reading line: word 4 (line 1, slot 15 to 20) at offset 12 + 5.
  assert.strictEqual(M.followTarget(L, 4, 12, 5), 12);
  assert.strictEqual(M.followTarget(L, 4, 9, 5), 10);
});

test('glide eases and jumps faster', () => {
  assert.ok(Math.abs(M.glide(0, 100, 0.35, 1000) - 63.212) < 0.01);
  assert.ok(Math.abs(M.glide(0, 5000, 0.15, 1000) - 3160.6) < 0.1);
  assert.strictEqual(M.glide(99.8, 100, 0.016, 1000), 100);
});

test('the word layout is built only while a voice-follow run arms it', () => {
  const g = M.createLayoutGate({ settleMs: 250 });
  assert.strictEqual(g.isArmed(), false);
  assert.strictEqual(g.ready(0), false); // typed prompter mode builds nothing
  g.later(0);
  g.soon(5);
  assert.strictEqual(g.ready(1000), false);
  g.arm(true, 1000);
  assert.strictEqual(g.isArmed(), true);
  assert.strictEqual(g.ready(1000), true); // armed: build on the next frame
  g.built();
  assert.strictEqual(g.ready(1001), false);
  g.arm(true, 1100); // armed again: nothing to rebuild
  assert.strictEqual(g.ready(1100), false);
  g.arm(false, 1200);
  g.soon(1200);
  assert.strictEqual(g.ready(5000), false); // disarmed again
  assert.strictEqual(g.isArmed(), false);
});

test('an HTML or zoom change rebuilds once things are unchanged for 250 ms', () => {
  const g = M.createLayoutGate({ settleMs: 250 });
  g.arm(true, 0);
  g.built();
  // Typing (or a zoom drag): a change every 100 ms, one rebuild 250 ms after the last.
  for (let t = 100; t <= 500; t += 100) {
    g.later(t);
    assert.strictEqual(g.ready(t + 99), false, 'at ' + (t + 99));
  }
  assert.strictEqual(g.ready(749), false);
  assert.strictEqual(g.ready(750), true);
  g.built();
  assert.strictEqual(g.ready(2000), false);
  // A resize or a font load rebuilds on the next frame, even while an HTML change settles.
  g.soon(3000);
  assert.strictEqual(g.ready(3000), true);
  g.built();
  g.later(4000);
  g.soon(4010);
  assert.strictEqual(g.ready(4010), true);
});

test('a target based on an old manual count is ignored', () => {
  assert.strictEqual(M.acceptFollow({ on: true, word: 5, seq: 2 }, 3), false);
  assert.strictEqual(M.acceptFollow({ on: true, word: 5, seq: 3 }, 3), true);
  assert.strictEqual(M.acceptFollow({ on: false, word: null, seq: 0 }, 3), true);
});
