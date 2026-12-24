'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { buildScenario, wordSentence, score, speechOnset, quietOnRatio, eventsBetween, gate, scenarioGates, statusOf, showGates } = require('../scripts/lib/follow-score');

const REFS = Array.from({ length: 50 }, (_, i) => ({ raw: 'sentence' + i }));

test('scenarios follow the spec', () => {
  const straight = buildScenario(REFS, 'straight');
  assert.strictEqual(straight.script.length, 12);
  assert.deepStrictEqual(straight.plan.map((p) => p.sentence), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

  const skip = buildScenario(REFS, 'skip');
  assert.strictEqual(skip.script.length, 15);
  assert.strictEqual(skip.plan.length, 12);
  assert.deepStrictEqual(skip.script.slice(6, 9), ['sentence12', 'sentence13', 'sentence14']);
  assert.deepStrictEqual(skip.plan.map((p) => p.ref), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepStrictEqual(skip.plan.map((p) => p.sentence), [0, 1, 2, 3, 4, 5, 9, 10, 11, 12, 13, 14]);

  const adlib = buildScenario(REFS, 'adlib');
  assert.strictEqual(adlib.script.length, 12);
  assert.strictEqual(adlib.plan.length, 14);
  assert.deepStrictEqual(adlib.plan.map((p, i) => (p.sentence === null ? i : -1)).filter((i) => i >= 0), [6, 7]);
  assert.deepStrictEqual([adlib.plan[6].ref, adlib.plan[7].ref], [15, 16]);
  assert.strictEqual(adlib.plan[8].sentence, 6);

  const repeat = buildScenario(REFS, 'repeat');
  assert.strictEqual(repeat.script.length, 12);
  assert.strictEqual(repeat.plan.length, 13);
  assert.strictEqual(repeat.plan[7].sentence, 7);
  assert.strictEqual(repeat.plan[8].sentence, 7);
  assert.strictEqual(repeat.plan[8].ref, 7);
  assert.strictEqual(repeat.plan[9].sentence, 8);
});

test('repeated sentences are dropped, keeping the first recording', () => {
  // Each sentence is recorded twice, the second time with other case and punctuation.
  const refs = [];
  for (let i = 0; i < 20; i++) refs.push({ raw: `Sentence ${i}.` }, { raw: `sentence ${i}` });
  const straight = buildScenario(refs, 'straight');
  assert.deepStrictEqual(straight.plan.map((p) => p.ref), [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22]);
  assert.strictEqual(straight.script[1], 'Sentence 1.');
  assert.deepStrictEqual(buildScenario(refs, 'skip').script.slice(6, 9), ['Sentence 12.', 'Sentence 13.', 'Sentence 14.']);
  const adlib = buildScenario(refs, 'adlib');
  assert.deepStrictEqual([adlib.plan[6].ref, adlib.plan[7].ref], [30, 32]);
  assert.strictEqual(buildScenario(refs, 'repeat').plan[8].ref, 14);
  assert.throws(() => buildScenario(refs.slice(0, 30), 'straight'), /17 different sentences/);
});

test('word sentences are counted with tokenize', () => {
  assert.deepStrictEqual(wordSentence(['Hello, world.', 'אז גבירותיי ורבותיי', 'end']), [0, 0, 1, 1, 1, 2]);
});

test('speech onset is the first frame above a tenth of the peak frame', () => {
  const rate = 16000;
  const clip = new Float32Array(rate); // 0.5 s of quiet hiss, then 0.5 s of a tone
  for (let i = 0; i < rate; i++) clip[i] = i < rate / 2 ? 0.01 * Math.sin(i * 1.3) : 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate);
  assert.strictEqual(speechOnset(clip, rate), 0.5);
  assert.strictEqual(speechOnset(new Float32Array(rate), rate), 0);
});

test('on ratio allows the lag', () => {
  const spans = [{ start: 0, end: 10, sentence: 0 }, { start: 10.6, end: 20, sentence: 1 }];
  const ws = [0, 0, 1, 1];
  const a = score({ track: [{ t: 0.5, word: 1 }, { t: 11.5, word: 2 }], spans, wordSentence: ws, lag: 1.5 });
  assert.strictEqual(a.onRatio, 1);
  const b = score({ track: [{ t: 0.5, word: 1 }, { t: 13, word: 2 }], spans, wordSentence: ws, lag: 1.5 });
  assert.ok(Math.abs(b.onRatio - 0.92) <= 0.01, 'onRatio ' + b.onRatio);
});

test('the default lag is 2.5 s', () => {
  const spans = [{ start: 0, end: 10, sentence: 0 }, { start: 10.6, end: 20, sentence: 1 }];
  const track = [{ t: 0.5, word: 1 }, { t: 12.5, word: 2 }];
  assert.strictEqual(score({ track, spans, wordSentence: [0, 0, 1, 1] }).onRatio, 1);
  assert.ok(score({ track, spans, wordSentence: [0, 0, 1, 1], lag: 1.5 }).onRatio < 1);
});

test('false jumps and ad-lib moves are counted', () => {
  const ws = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
  const spans = [
    { start: 0, end: 5, sentence: 0 },
    { start: 5.6, end: 10, sentence: 1 },
    { start: 10.6, end: 15, sentence: null },
    { start: 15.6, end: 20, sentence: 2 },
  ];
  const jump = score({ track: [{ t: 1, word: 2 }, { t: 6, word: 4 }, { t: 7, word: 16 }], spans, wordSentence: ws });
  assert.strictEqual(jump.falseJumps, 1);
  assert.strictEqual(jump.adlibMoves, 0);

  const adlib = score({ track: [{ t: 1, word: 2 }, { t: 6, word: 5 }, { t: 12, word: 8 }], spans, wordSentence: ws });
  assert.strictEqual(adlib.adlibMoves, 1);
  assert.strictEqual(adlib.falseJumps, 0);

  const small = score({ track: [{ t: 1, word: 2 }, { t: 6, word: 5 }, { t: 12, word: 7 }], spans, wordSentence: ws });
  assert.strictEqual(small.adlibMoves, 0);
});

test('false jumps allow the lag window', () => {
  const ws = [0, 0, 1, 1, 2, 2, 3, 3];
  // Skip: the audio goes from sentence 0 to sentence 3.
  const spans = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 10, sentence: 3 }];
  // A late move to the end of sentence 0, still inside the 2.5 s window: not false.
  assert.strictEqual(score({ track: [{ t: 6, word: 1 }], spans, wordSentence: ws }).falseJumps, 0);
  // The same move once sentence 0 is out of the window: false.
  assert.strictEqual(score({ track: [{ t: 8, word: 1 }], spans, wordSentence: ws }).falseJumps, 1);
  // During an ad-lib, the most recent sentence counts.
  const adlibSpans = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 15, sentence: null }, { start: 15.6, end: 20, sentence: 1 }];
  assert.strictEqual(score({ track: [{ t: 12, word: 1 }], spans: adlibSpans, wordSentence: ws }).falseJumps, 0);
  assert.strictEqual(score({ track: [{ t: 12, word: 6 }], spans: adlibSpans, wordSentence: ws }).falseJumps, 1);
});

test('recovery is timed from the first span after the event', () => {
  const ws = [0, 0, 1, 1, 2, 2, 3, 3];
  // Skip: the audio goes from sentence 0 to sentence 3.
  const skipSpans = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 10, sentence: 3 }];
  const skip = score({ track: [{ t: 1, word: 1 }, { t: 7.1, word: 7 }], spans: skipSpans, wordSentence: ws });
  assert.ok(Math.abs(skip.recoverSec - 1.5) < 1e-9, 'recoverSec ' + skip.recoverSec);
  // Ad-lib: timed from the first scripted span after it.
  const adlibSpans = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 8, sentence: null }, { start: 8.6, end: 12, sentence: 1 }];
  const adlib = score({ track: [{ t: 1, word: 1 }, { t: 10, word: 2 }], spans: adlibSpans, wordSentence: ws });
  assert.ok(Math.abs(adlib.recoverSec - 1.4) < 1e-9, 'recoverSec ' + adlib.recoverSec);
  // Never reached, and no event at all.
  assert.strictEqual(score({ track: [{ t: 1, word: 1 }], spans: skipSpans, wordSentence: ws }).recoverSec, null);
  const straight = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 10, sentence: 1 }];
  assert.strictEqual(score({ track: [], spans: straight, wordSentence: ws }).recoverSec, null);
});

test('a repeat is timed until the cursor moves back onto the repeated sentence', () => {
  const ws = [0, 0, 1, 1, 1, 2, 2];
  const spans = [
    { start: 0, end: 5, sentence: 0 },
    { start: 5.6, end: 10, sentence: 1 },
    { start: 10.6, end: 15, sentence: 1 },
    { start: 15.6, end: 20, sentence: 2 },
  ];
  // Already on sentence 1 when the repeat starts, then a forward move within it (not back), then back.
  const track = [{ t: 1, word: 1 }, { t: 6, word: 2 }, { t: 7, word: 3 }, { t: 10.8, word: 4 }, { t: 12, word: 2 }];
  assert.ok(Math.abs(score({ track, spans, wordSentence: ws }).recoverSec - 1.4) < 1e-9);
  assert.strictEqual(score({ track: track.slice(0, 4), spans, wordSentence: ws }).recoverSec, null);
});

test('engine silence is found from the event times', () => {
  const spans = [{ start: 0, end: 10, sentence: 0 }, { start: 10.6, end: 20, sentence: 1 }];
  const ws = [0, 0, 1, 1];
  // The engine says nothing after 1 s, so the cursor never reaches sentence 1.
  const track = [{ t: 0.5, word: 1 }];
  assert.ok(score({ track, spans, wordSentence: ws }).onRatio < 0.9);
  const q = quietOnRatio({ track, spans, wordSentence: ws, eventTimes: [0.5, 1] });
  assert.strictEqual(q.onRatio, 1);
  assert.deepStrictEqual(q.gaps, [{ from: 1, to: 20 }]);
  // Normal output every second leaves nothing out.
  const steady = Array.from({ length: 20 }, (_, i) => i + 0.5);
  const r = quietOnRatio({ track, spans, wordSentence: ws, eventTimes: steady });
  assert.deepStrictEqual(r.gaps, []);
  assert.ok(r.onRatio < 0.9);
  assert.strictEqual(eventsBetween([0.5, 1, 6, 9.9], 1, 9), 2);
  assert.strictEqual(eventsBetween([0.5, 1], 2, 6), 0);
});

test('a ruled known limit holds only up to its ceiling', () => {
  const known = { metric: 'recoverSec', ceiling: 6, reason: 'engine dropout before the ad-lib' };
  const miss = (value, k) => gate({ name: 'recoverSec', value, rule: '<= 4', ok: false, known: k });
  const within = miss(4.62, known);
  assert.strictEqual(within.status, 'KNOWN LIMIT');
  assert.match(within.evidence, /ceiling 6/);
  assert.match(within.evidence, /engine dropout before the ad-lib/);
  assert.strictEqual(miss(6.5, known).status, 'FAIL');
  assert.strictEqual(miss(4.62, null).status, 'FAIL');
  assert.strictEqual(miss(null, known).status, 'FAIL');
  assert.strictEqual(gate({ name: 'recoverSec', value: 3, rule: '<= 4', ok: true, known }).status, 'PASS');
});

test('scenario gates apply the known limit for their metric only', () => {
  const spans = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 8, sentence: null }, { start: 8.6, end: 14, sentence: 1 }];
  const run = { track: [{ t: 1, word: 1 }, { t: 13.22, word: 2 }], spans, wordSentence: [0, 0, 1, 1], eventTimes: [1, 9, 13.22] };
  const metrics = score({ track: run.track, spans, wordSentence: run.wordSentence });
  const known = [{ metric: 'recoverSec', ceiling: 6, reason: 'r' }];
  const g = scenarioGates({ kind: 'adlib', metrics, ...run, known });
  assert.deepStrictEqual(g.map((x) => [x.name, x.status]), [['recoverSec', 'KNOWN LIMIT'], ['adlibMoves', 'PASS'], ['falseJumps', 'PASS']]);
  assert.strictEqual(statusOf(g), 'KNOWN LIMIT');
  assert.strictEqual(statusOf(scenarioGates({ kind: 'adlib', metrics, ...run, known: [] })), 'FAIL');
  assert.strictEqual(statusOf(scenarioGates({ kind: 'adlib', metrics, ...run, known: [{ metric: 'onRatio', ceiling: 6, reason: 'r' }] })), 'FAIL');
});

// ---- final review M2: ad-lib net displacement ----

test('an ad-lib fails when the cursor creeps away from the word it held', () => {
  // Sentences 0..2 of 10 words each; an ad-lib from 20 to 30 s between sentences 0 and 1.
  const ws = [...Array(10).fill(0), ...Array(10).fill(1), ...Array(10).fill(2)];
  const spans = [{ start: 0, end: 20, sentence: 0 }, { start: 20, end: 30, sentence: null }, { start: 30, end: 40, sentence: 1 }, { start: 40, end: 50, sentence: 2 }];
  // The final-review probe: word 9 by 19 s, then 2 words at a time through the ad-lib.
  const creep = [{ t: 5, word: 4 }, { t: 19, word: 9 }, { t: 21, word: 11 }, { t: 23, word: 13 }, { t: 25, word: 15 }, { t: 27, word: 17 }, { t: 29, word: 19 }];
  const m = score({ track: creep, spans, wordSentence: ws });
  assert.strictEqual(m.adlibMoves, 4); // 13, 15, 17 and 19 are more than 2 words from 9
  const eventTimes = Array.from({ length: 100 }, (_, i) => i * 0.5);
  const g = scenarioGates({ kind: 'adlib', metrics: m, track: creep, spans, wordSentence: ws, eventTimes });
  assert.strictEqual(g.find((x) => x.name === 'adlibMoves').status, 'FAIL');
  assert.strictEqual(statusOf(g), 'FAIL');
  // Small moves that stay within 2 words of the held word are not ad-lib moves.
  const jitter = [{ t: 19, word: 9 }, { t: 22, word: 10 }, { t: 25, word: 11 }, { t: 28, word: 9 }];
  assert.strictEqual(score({ track: jitter, spans, wordSentence: ws }).adlibMoves, 0);
});

test('an ad-lib\'s leading silence counts, and consecutive ad-libs share the held word', () => {
  const ws = [...Array(10).fill(0), ...Array(10).fill(1), ...Array(10).fill(2)];
  // Sentence 0 ends at 20 s; two ad-lib recordings whose speech starts at 22 s and 27 s.
  const spans = [{ start: 0, end: 20, sentence: 0 }, { start: 22, end: 26, sentence: null }, { start: 27, end: 30, sentence: null }, { start: 30.6, end: 40, sentence: 1 }];
  assert.strictEqual(score({ track: [{ t: 19, word: 9 }, { t: 21, word: 14 }], spans, wordSentence: ws }).adlibMoves, 1);
  // 2 words in each ad-lib is 4 words from the word held when the first began.
  assert.strictEqual(score({ track: [{ t: 19, word: 9 }, { t: 24, word: 11 }, { t: 28, word: 13 }], spans, wordSentence: ws }).adlibMoves, 1);
  // Moves after the ad-lib, once sentence 1 plays, are not ad-lib moves.
  assert.strictEqual(score({ track: [{ t: 19, word: 9 }, { t: 32, word: 14 }], spans, wordSentence: ws }).adlibMoves, 0);
});

// ---- final review M3: the engine-limit exclusion is capped ----

// 12 sentences of 10 words, 10 s each with 0.6 s gaps. The cursor is on time except while the
// engine is silent from `from` to `to`, and catches up `late` seconds after it speaks again.
function engineSilence(from, to, late) {
  const ws = [];
  for (let s = 0; s < 12; s++) for (let i = 0; i < 10; i++) ws.push(s);
  const spans = [];
  for (let s = 0; s < 12; s++) spans.push({ start: s * 10.6, end: s * 10.6 + 10, sentence: s });
  const track = [];
  for (let s = 0; s < 12; s++) {
    for (let i = 0; i < 10; i++) {
      let t = s * 10.6 + i + 0.9;
      if (t > from && t < to) continue;
      if (t >= to && t < to + late) t = to + late;
      track.push({ t, word: s * 10 + i });
    }
  }
  track.sort((a, b) => a.t - b.t);
  const eventTimes = [];
  for (let t = 0.5; t < 130; t += 0.5) if (!(t > from && t < to)) eventTimes.push(t);
  const metrics = score({ track, spans, wordSentence: ws });
  return { kind: 'straight', metrics, track, spans, wordSentence: ws, eventTimes };
}

test('an onRatio engine limit is allowed while it leaves out at most 10% of speech', () => {
  const run = engineSilence(42, 53, 6);
  assert.ok(run.metrics.onRatio < 0.9, 'onRatio ' + run.metrics.onRatio);
  const q = quietOnRatio(run);
  assert.ok(Math.abs(q.excluded - 78 / 1200) < 1e-9, 'excluded ' + q.excluded);
  const g = scenarioGates(run)[0];
  assert.strictEqual(g.status, 'ENGINE LIMIT');
  assert.match(g.evidence, /no engine events in 42\.00-53\.00 s/);
  assert.match(g.evidence, /6\.5% of speech samples left out \(cap 10%\)/);
});

test('an onRatio engine limit that leaves out more than 10% of speech fails', () => {
  // The final-review probe: the engine goes silent after 5 s of the read.
  const ws = [];
  for (let s = 0; s < 12; s++) for (let i = 0; i < 10; i++) ws.push(s);
  const spans = [];
  for (let s = 0; s < 12; s++) spans.push({ start: s * 10.6, end: s * 10.6 + 10, sentence: s });
  const track = [{ t: 2, word: 3 }, { t: 4, word: 6 }];
  const run = { kind: 'straight', metrics: score({ track, spans, wordSentence: ws }), track, spans, wordSentence: ws, eventTimes: [1, 2, 3, 4, 5] };
  assert.strictEqual(quietOnRatio(run).onRatio, 1);
  assert.ok(quietOnRatio(run).excluded > 0.8);
  assert.strictEqual(scenarioGates(run)[0].status, 'FAIL');
  // A long silence the cursor recovers from at once still leaves out too much.
  const long = engineSilence(30, 60, 0.5);
  assert.ok(quietOnRatio(long).onRatio >= 0.9 && quietOnRatio(long).excluded > 0.1);
  assert.strictEqual(scenarioGates(long)[0].status, 'FAIL');
});

test('a recovery engine limit needs an event-free window', () => {
  const ws = [0, 0, 1, 1, 2, 2, 3, 3];
  // Skip: the audio goes from sentence 0 to sentence 3, and the cursor never gets there.
  const spans = [{ start: 0, end: 5, sentence: 0 }, { start: 5.6, end: 10, sentence: 3 }];
  const track = [{ t: 1, word: 1 }];
  const metrics = score({ track, spans, wordSentence: ws });
  assert.strictEqual(metrics.recoverSec, null);
  const silent = scenarioGates({ kind: 'skip', metrics, track, spans, wordSentence: ws, eventTimes: [0.5, 1, 1.5, 9.7] })[0];
  assert.strictEqual(silent.status, 'ENGINE LIMIT');
  assert.strictEqual(silent.evidence, 'no engine events in 5.60-9.60 s');
  const heard = scenarioGates({ kind: 'skip', metrics, track, spans, wordSentence: ws, eventTimes: [0.5, 1, 6.2, 9.7] })[0];
  assert.strictEqual(heard.status, 'FAIL');
});

// ---- final review M4: quarter checkpoints on the show recording ----

test('the show gate checks the quarters against the audio time', () => {
  const words = 175;
  const audioSec = 193.8;
  // As live check V1: 25% at 33.1 s, 50% at 67.1 s, 75% at 107.4 s, 95% at 176.5 s, the end at 190 s.
  const good = [{ t: 10, word: 20 }, { t: 33.1, word: 44 }, { t: 67.1, word: 88 }, { t: 107.4, word: 132 }, { t: 176.5, word: 167 }, { t: 190, word: 174 }];
  const ok = showGates({ track: good, words, audioSec });
  assert.deepStrictEqual(ok.gates.map((g) => [g.name, g.status]), [
    ['reached', 'PASS'], ['maxBack', 'PASS'], ['reach25', 'PASS'], ['reach50', 'PASS'], ['reach75', 'PASS'], ['reach95', 'PASS'],
  ]);
  assert.strictEqual(ok.metrics.quarters[25], 33.1);
  assert.strictEqual(statusOf(ok.gates), 'PASS');
  // Stuck near the start, then a jump near the end that holds: reached and maxBack pass, the quarters don't.
  const late = [{ t: 20, word: 30 }, { t: 185, word: 172 }];
  const bad = showGates({ track: late, words, audioSec });
  const by = Object.fromEntries(bad.gates.map((g) => [g.name, g.status]));
  assert.deepStrictEqual(by, { reached: 'PASS', maxBack: 'PASS', reach25: 'FAIL', reach50: 'FAIL', reach75: 'FAIL', reach95: 'PASS' });
  assert.strictEqual(statusOf(bad.gates), 'FAIL');
  // A quarter never reached fails too.
  const never = showGates({ track: [{ t: 30, word: 60 }], words, audioSec });
  assert.strictEqual(never.gates.find((g) => g.name === 'reach50').status, 'FAIL');
  assert.strictEqual(never.metrics.quarters[50], null);
});
