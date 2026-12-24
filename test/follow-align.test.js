const test = require('node:test');
const assert = require('node:assert');
const { createAligner } = require('../ai/follow-align');
const W = require('../ai/follow-words');

const SYL = ['ka', 'lo', 'mi', 're', 'su', 'ti', 'vo', 'ne', 'da', 'pe', 'go', 'hu', 'zi', 'fa', 'ro', 'be'];
function makeScript(n, seed = 7) {
  let s = seed;
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
  const out = new Set();
  while (out.size < n) out.add(SYL[Math.floor(rnd() * 16)] + SYL[Math.floor(rnd() * 16)] + SYL[Math.floor(rnd() * 16)]);
  return [...out];
}
const say = (S, a, b) => S.slice(a, b + 1).join(' '); // words a..b inclusive
const ADLIB = 'brusk plimtor gastwen woxel jundra yarpic quoff thrisk';

const S = makeScript(400);

function readTo(al, n) {
  let r;
  for (let i = 1; i <= n; i++) r = al.hear(say(S, 0, i), false);
  return r;
}

test('reading on moves the cursor word by word', () => {
  const al = createAligner(S);
  const r = readTo(al, 9);
  assert.strictEqual(al.position(), 9);
  assert.strictEqual(r.kind, 'follow');
});

test('one heard word is not enough', () => {
  const al = createAligner(S);
  assert.deepStrictEqual(al.hear(S[5], false), { word: 0, kind: 'hold' });
  assert.deepStrictEqual(al.hear(say(S, 5, 6), false), { word: 6, kind: 'follow' });
});

test('an ad-lib holds', () => {
  const al = createAligner(S);
  readTo(al, 10);
  assert.deepStrictEqual(al.hear(ADLIB, false), { word: 10, kind: 'hold' });
  assert.deepStrictEqual(al.hear(ADLIB, true), { word: 10, kind: 'hold' });
});

test('skip ahead needs four words', () => {
  const al = createAligner(S);
  readTo(al, 10);
  assert.deepStrictEqual(al.hear(say(S, 50, 52), true), { word: 10, kind: 'hold' });
  assert.deepStrictEqual(al.hear(say(S, 50, 53), true), { word: 53, kind: 'jump' });
});

test('going back needs four words', () => {
  const al = createAligner(S);
  al.anchor(60);
  assert.deepStrictEqual(al.hear(say(S, 30, 32), true), { word: 60, kind: 'hold' });
  assert.deepStrictEqual(al.hear(say(S, 30, 33), true), { word: 33, kind: 'back' });
});

test('a repeated sentence in the script picks the nearest forward copy', () => {
  const S2 = makeScript(200);
  for (let i = 0; i < 5; i++) S2[90 + i] = S2[60 + i];
  const al = createAligner(S2);
  al.anchor(85);
  assert.strictEqual(al.hear(say(S2, 60, 64), true).word, 94);
});

test('a partial that revises its last word moves back by one at most', () => {
  const al = createAligner(S);
  al.hear(say(S, 0, 7), false);
  assert.strictEqual(al.position(), 7);
  al.hear(say(S, 0, 6) + ' ' + ADLIB.split(' ')[0], false);
  assert.strictEqual(al.position(), 6);
});

test('recent words span finals and the partial', () => {
  const al = createAligner(S);
  al.hear(say(S, 0, 2), true);
  assert.strictEqual(al.hear(S[3], false).word, 3);
});

test('anchor clears the recent words', () => {
  const al = createAligner(S);
  al.hear(say(S, 0, 5), true);
  al.anchor(20);
  // With S0..S5 still recent, S6 would carry the cursor back to 6 (7 strong words).
  assert.deepStrictEqual(al.hear(S[6], false), { word: 20, kind: 'hold' });
});

// Partials are cumulative: the next partial of a phrase repeats every word heard before a
// re-anchor. anchor(word, barrier) skips that many leading words of the phrase in flight.
test('after a re-anchor, the words already heard of the phrase in flight are skipped', () => {
  const al = createAligner(S);
  for (let i = 1; i <= 9; i++) al.hear(say(S, 0, i), false);
  al.anchor(30, 10); // the partial in flight had 10 words
  assert.deepStrictEqual(al.hear(say(S, 0, 10), false), { word: 30, kind: 'hold' });
  assert.deepStrictEqual(al.hear(say(S, 0, 10) + ' ' + say(S, 31, 32), false), { word: 32, kind: 'follow' });
});

test('the final of the phrase in flight skips them too, and the next phrase is unaffected', () => {
  const al = createAligner(S);
  for (let i = 101; i <= 109; i++) al.hear(say(S, 100, i), false);
  assert.strictEqual(al.position(), 109);
  al.anchor(60, 10); // the operator moved back
  assert.deepStrictEqual(al.hear(say(S, 100, 110), false), { word: 60, kind: 'hold' });
  assert.deepStrictEqual(al.hear(say(S, 100, 110), true), { word: 60, kind: 'hold' });
  assert.deepStrictEqual(al.hear(say(S, 61, 62), false), { word: 62, kind: 'follow' });
});

test('a final noted while nothing may move ends the phrase in flight', () => {
  const al = createAligner(S);
  for (let i = 1; i <= 9; i++) al.hear(say(S, 0, i), false);
  al.anchor(30, 10);
  al.note(say(S, 0, 11), false); // heard while paused: nothing is matched
  assert.strictEqual(al.position(), 30);
  al.note(say(S, 0, 12), true); // the phrase ended while paused
  assert.strictEqual(al.position(), 30);
  assert.deepStrictEqual(al.hear(say(S, 31, 32), false), { word: 32, kind: 'follow' });
});

test('nikud in the script matches plain speech', () => {
  const script = W.tokenize('בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם וְאֵת הָאָרֶץ').map((t) => t.norm);
  const al = createAligner(script);
  assert.strictEqual(al.hear('בראשית ברא אלוהים את השמים', false).word, 4);
});

test('never past the end', () => {
  const al = createAligner(S);
  al.anchor(5000);
  assert.strictEqual(al.position(), 399);
});

test('an empty script is safe', () => {
  const al = createAligner([]);
  assert.strictEqual(al.position(), null);
  assert.deepStrictEqual(al.hear('x y z', true), { word: null, kind: 'hold' });
});
