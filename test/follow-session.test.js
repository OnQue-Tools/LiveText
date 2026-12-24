'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createFollowSession } = require('../ai/follow-session');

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

function setup() {
  const sent = [];
  let t = 0;
  const s = createFollowSession({ send: (m) => sent.push(m), now: () => t });
  s.setWords(S);
  return { s, sent, last: () => sent[sent.length - 1], at: (ms) => { t = ms; } };
}

test('sends targets tagged with the latest manual count', () => {
  const { s, last } = setup();
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.hear(say(S, 0, 4), false);
  assert.deepStrictEqual(last(), { on: true, word: 4, seq: 3 });
  assert.strictEqual(s.word(), 4);
  assert.strictEqual(s.status(), 'following');
});

test('pauses while the speed is not zero and re-anchors when it returns', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.hear(say(S, 0, 4), false);
  s.setSpeed(2);
  assert.strictEqual(s.status(), 'paused');
  const n = sent.length;
  s.hear(say(S, 0, 6), false);
  s.hear(say(S, 0, 6), true); // the phrase ends while paused
  assert.strictEqual(sent.length, n);
  s.outputState({ word: 40, manualSeq: 9, words: 400 });
  assert.strictEqual(sent.length, n);
  s.setSpeed(0);
  s.hear(say(S, 41, 42), false);
  assert.deepStrictEqual(last(), { on: true, word: 42, seq: 9 });
  assert.strictEqual(s.status(), 'following');
});

test('a marker jump re-anchors', () => {
  const { s, last } = setup();
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.hear(say(S, 0, 4), false);
  s.hear(say(S, 0, 4), true); // the phrase ends
  s.outputState({ word: 80, manualSeq: 10, words: 400 });
  s.hear(say(S, 81, 82), false);
  assert.deepStrictEqual(last(), { on: true, word: 82, seq: 10 });
});

test('a word count mismatch sends nothing', () => {
  const { s, sent, last } = setup();
  s.hear(say(S, 0, 4), true); // no output report yet: the counts differ
  assert.strictEqual(sent.length, 0);
  assert.strictEqual(s.status(), 'no-output');
  s.outputState({ word: 0, manualSeq: 3, words: 401 });
  s.hear(say(S, 0, 5), true);
  assert.strictEqual(sent.length, 0);
  assert.strictEqual(s.status(), 'holding');
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.hear(say(S, 0, 6), false);
  assert.deepStrictEqual(last(), { on: true, word: 6, seq: 3 });
  assert.strictEqual(s.status(), 'following');
});

test('toggle off stops and on resumes from the reading word', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.hear(say(S, 0, 4), false);
  s.setEnabled(false);
  assert.deepStrictEqual(last(), { on: false, word: null, seq: 3 });
  assert.strictEqual(s.status(), 'off');
  const n = sent.length;
  s.hear(say(S, 0, 8), false);
  s.hear(say(S, 0, 8), true); // the phrase ends while follow is off
  assert.strictEqual(sent.length, n);
  s.outputState({ word: 120, manualSeq: 3, words: 400 });
  assert.strictEqual(sent.length, n);
  s.setEnabled(true);
  assert.deepStrictEqual(last(), { on: true, word: 120, seq: 3 });
  assert.strictEqual(s.status(), 'following');
  s.hear(say(S, 121, 122), false);
  assert.deepStrictEqual(last(), { on: true, word: 122, seq: 3 });
});

test('status is holding when nothing matches for 3 s', () => {
  const { s, at } = setup();
  const report = () => s.outputState({ word: 0, manualSeq: 3, words: 400, ok: true }); // 10 Hz
  report();
  s.hear(say(S, 0, 4), true);
  assert.strictEqual(s.status(), 'following');
  at(0);
  s.hear(ADLIB, false);
  assert.strictEqual(s.status(), 'following');
  at(2999);
  report();
  s.hear(ADLIB, false);
  assert.strictEqual(s.status(), 'following');
  at(3001);
  report();
  s.hear(ADLIB, false);
  assert.strictEqual(s.status(), 'holding');
});

test('status is no-output with no report yet, a stale report or a broken output', () => {
  const { s, at } = setup();
  assert.strictEqual(s.status(), 'no-output'); // no report yet
  s.outputState({ word: 0, manualSeq: 3, words: 400, ok: true });
  assert.strictEqual(s.status(), 'following');
  at(1000);
  assert.strictEqual(s.status(), 'following');
  at(1001);
  assert.strictEqual(s.status(), 'no-output'); // the reports stopped
  s.outputState({ word: 0, manualSeq: 3, words: 400, ok: true });
  assert.strictEqual(s.status(), 'following');
  s.outputState({ word: 0, manualSeq: 3, words: 401, ok: true });
  assert.strictEqual(s.status(), 'holding'); // counts differ while reports arrive
  s.outputState({ word: null, manualSeq: 3, words: 0, ok: false });
  assert.strictEqual(s.status(), 'no-output'); // the output's follow code broke
  s.setSpeed(2);
  assert.strictEqual(s.status(), 'paused');
  s.setSpeed(0);
  s.setEnabled(false);
  assert.strictEqual(s.status(), 'off');
});

test('after a stop, the last report from the output wins', () => {
  const { s, last } = setup();
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.setSpeed(2);
  s.outputState({ word: 50, manualSeq: 20, words: 400 });
  s.setSpeed(0); // re-anchors at 50, but the output moved on before it got the stop
  s.outputState({ word: 70, manualSeq: 21, words: 400 });
  s.outputState({ word: 70, manualSeq: 21, words: 400 });
  s.hear(say(S, 71, 72), false);
  assert.deepStrictEqual(last(), { on: true, word: 72, seq: 21 });
});

test('an edit re-anchors at the reading-line word once the counts agree', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 3, words: 400 });
  s.hear(say(S, 0, 4), false);
  const S2 = S.slice(0, 100).concat(['extra', 'words'], S.slice(100));
  s.setWords(S2);
  const n = sent.length;
  s.hear(say(S2, 0, 6), false);
  s.hear(say(S2, 0, 6), true); // the phrase ends
  assert.strictEqual(sent.length, n); // the output still has the old script
  assert.strictEqual(s.status(), 'holding');
  s.outputState({ word: 150, manualSeq: 3, words: 402 });
  s.hear(say(S2, 151, 152), false);
  assert.deepStrictEqual(last(), { on: true, word: 152, seq: 3 });
});

test('an empty script and a missing report are safe', () => {
  const sent = [];
  const s = createFollowSession({ send: (m) => sent.push(m), now: () => 0 });
  assert.strictEqual(s.word(), null);
  s.hear('anything at all', false);
  s.setWords([]);
  s.outputState({ word: null, manualSeq: 0, words: 0 });
  s.hear('anything at all', true);
  s.setSpeed(3);
  s.setSpeed(0);
  s.setEnabled(false);
  s.setEnabled(true);
  assert.deepStrictEqual(sent.filter((m) => m.on), []);
  assert.strictEqual(s.word(), null);
});

// Speech in flight (final review C1). Partials are cumulative: the next partial of a phrase
// repeats every word heard before the operator moved the script. Those words must not drag it back.
function readPhrase(s, a, b) { for (let i = a + 1; i <= b; i++) s.hear(say(S, a, i), false); }

test('(a) a marker jump while a phrase is in flight: its next partials hold', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 1, words: 400 });
  readPhrase(s, 0, 9);
  assert.deepStrictEqual(last(), { on: true, word: 9, seq: 1 });
  s.outputState({ word: 100, manualSeq: 2, words: 400 }); // marker jump
  const n = sent.length;
  s.hear(say(S, 0, 10), false);
  assert.strictEqual(sent.length, n);
  s.hear(say(S, 0, 10) + ' ' + say(S, 101, 102), false);
  assert.deepStrictEqual(last(), { on: true, word: 102, seq: 2 });
});

test('(a) the same with the marker inside the search window behind the new place', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 1, words: 400 });
  readPhrase(s, 0, 9);
  s.outputState({ word: 30, manualSeq: 2, words: 400 }); // S0..S9 are within 40 words of 30
  const n = sent.length;
  s.hear(say(S, 0, 10), false);
  assert.strictEqual(sent.length, n);
  s.hear(say(S, 0, 10) + ' ' + say(S, 31, 32), false);
  assert.deepStrictEqual(last(), { on: true, word: 32, seq: 2 });
});

test('(b) a pitch move while a phrase is in flight: partials heard while paused count too', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 1, words: 400 });
  readPhrase(s, 0, 9);
  s.setSpeed(3);
  for (let i = 10; i <= 14; i++) s.hear(say(S, 0, i), false); // not matched while paused
  s.outputState({ word: 48, manualSeq: 120, words: 400 });
  s.setSpeed(0);
  s.outputState({ word: 48, manualSeq: 121, words: 400 }); // the last manual frame
  const n = sent.length;
  s.hear(say(S, 0, 15), false);
  assert.strictEqual(sent.length, n);
  s.hear(say(S, 0, 15) + ' ' + say(S, 49, 50), false);
  assert.deepStrictEqual(last(), { on: true, word: 50, seq: 121 });
});

test('(c) the final of the phrase in flight holds, and (d) the next phrase follows', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 1, words: 400 });
  readPhrase(s, 0, 9);
  s.setSpeed(3);
  for (let i = 10; i <= 14; i++) s.hear(say(S, 0, i), false);
  s.outputState({ word: 48, manualSeq: 120, words: 400 });
  s.setSpeed(0);
  const n = sent.length;
  s.hear(say(S, 0, 15), true);
  assert.strictEqual(sent.length, n);
  s.hear(say(S, 49, 50), false);
  assert.deepStrictEqual(last(), { on: true, word: 50, seq: 120 });
});

test('(d) a phrase that ended while paused leaves the next phrase whole', () => {
  const { s, last } = setup();
  s.outputState({ word: 0, manualSeq: 1, words: 400 });
  readPhrase(s, 0, 9);
  s.setSpeed(3);
  s.hear(say(S, 0, 12), true); // the final arrives while paused
  s.outputState({ word: 48, manualSeq: 120, words: 400 });
  s.setSpeed(0);
  s.hear(say(S, 49, 50), false);
  assert.deepStrictEqual(last(), { on: true, word: 50, seq: 120 });
});

test('(e) follow off and on while a phrase is in flight', () => {
  const { s, sent, last } = setup();
  s.outputState({ word: 0, manualSeq: 1, words: 400 });
  readPhrase(s, 0, 9);
  s.setEnabled(false);
  for (let i = 10; i <= 14; i++) s.hear(say(S, 0, i), false); // not matched while off
  s.outputState({ word: 48, manualSeq: 2, words: 400 }); // the operator moved the script meanwhile
  s.setEnabled(true);
  assert.deepStrictEqual(last(), { on: true, word: 48, seq: 2 });
  const n = sent.length;
  s.hear(say(S, 0, 15), false);
  s.hear(say(S, 0, 15), true);
  assert.strictEqual(sent.length, n);
  s.hear(say(S, 49, 50), false);
  assert.deepStrictEqual(last(), { on: true, word: 50, seq: 2 });
});
