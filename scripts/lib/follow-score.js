'use strict';
// Voice follow evaluation, pure parts: builds the test scenarios from FLEURS sentences and scores
// a cursor track against what the audio says. scripts/eval-follow.js runs the engine.
// Spec: docs/specs/2026-11-15-voice-follow-design.md section 6 (revised during Task 3).
const { tokenize } = require('../../ai/follow-words');

const EPS = 1e-9;
const LAG = 2.5;
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, k) => a + k);
const textKey = (raw) => tokenize(String(raw || '')).map((t) => t.norm).join(' ');

// FLEURS records each sentence 2 to 3 times. The ref index of each different sentence's first
// recording, in order.
function distinctRefs(refs) {
  const seen = new Set();
  const out = [];
  refs.forEach((r, i) => {
    const k = textKey(r.raw);
    if (!seen.has(k)) { seen.add(k); out.push(i); }
  });
  return out;
}

// The script (refs' raw text, in script order) and the audio order. Each plan entry is one
// recording: the ref it plays and the script sentence it says, or null for an ad-lib.
// Sentence numbers below count different sentences only.
function buildScenario(refs, kind) {
  const d = distinctRefs(refs);
  if (d.length < 17) throw new Error(`need 17 different sentences, have ${d.length}`);
  const base = range(0, 11);
  let scriptIdx = base;
  let audio;
  if (kind === 'straight') audio = base;
  else if (kind === 'skip') { scriptIdx = [...range(0, 5), 12, 13, 14, ...range(6, 11)]; audio = base; }
  else if (kind === 'adlib') audio = [...range(0, 5), 15, 16, ...range(6, 11)];
  else if (kind === 'repeat') audio = [...range(0, 7), 7, ...range(8, 11)];
  else throw new Error('unknown scenario ' + kind);
  return {
    script: scriptIdx.map((k) => refs[d[k]].raw),
    plan: audio.map((k) => {
      const s = scriptIdx.indexOf(k);
      return { ref: d[k], sentence: s < 0 ? null : s };
    }),
  };
}

// The script sentence of each script word, in the order the aligner numbers them.
function wordSentence(script) {
  const out = [];
  script.forEach((s, i) => { for (let n = tokenize(s).length; n > 0; n--) out.push(i); });
  return out;
}

// Seconds from the clip's start to its speech: the first 20 ms frame whose RMS is above 10% of
// the clip's loudest frame. 0 for a silent clip.
function speechOnset(samples, rate = 16000) {
  const frame = Math.round(rate * 0.02);
  const rms = [];
  for (let p = 0; p < samples.length; p += frame) {
    const end = Math.min(samples.length, p + frame);
    let sum = 0;
    for (let i = p; i < end; i++) sum += samples[i] * samples[i];
    rms.push(Math.sqrt(sum / (end - p)));
  }
  const peak = Math.max(0, ...rms);
  if (!(peak > 0)) return 0;
  const first = rms.findIndex((r) => r > peak * 0.1);
  return (first * frame) / rate;
}

// The first ad-lib, skip or repeat in the audio, and the scripted span recovery is timed from:
// the first scripted span after an ad-lib, the span after a skip, or the repeated span.
function eventSpan(spans) {
  let last = null;
  for (let i = 0; i < spans.length; i++) {
    const s = spans[i].sentence;
    if (s === null) {
      const span = spans.slice(i + 1).find((x) => x.sentence !== null);
      return span ? { kind: 'adlib', span } : null;
    }
    if (last !== null && s === last) return { kind: 'repeat', span: spans[i] };
    if (last !== null && s !== last + 1) return { kind: 'skip', span: spans[i] };
    last = s;
  }
  return null;
}

function cursor(track) {
  return (t) => {
    let w = 0;
    for (const p of track) { if (p.t <= t + EPS) w = p.word; else break; }
    return w;
  };
}

// Every step over speech time (the scripted spans): is the cursor's sentence one spoken at some
// time in [t - lag, t]?
function samples(track, spans, ws, lag, step) {
  const wordAt = cursor(track);
  const scripted = spans.filter((s) => s.sentence !== null);
  const out = [];
  for (const sp of scripted) {
    const n = Math.ceil((sp.end - sp.start) / step - EPS);
    for (let k = 0; k < n; k++) {
      const t = sp.start + k * step;
      const cs = ws[wordAt(t)];
      out.push({ t, on: scripted.some((o) => o.sentence === cs && o.start <= t + EPS && o.end >= t - lag - EPS) });
    }
  }
  return out;
}

const ADLIB_MAX = 2; // words the cursor may stray during an ad-lib

// The ad-libs (sentence null), consecutive ones together, each with its leading silence: from the
// end of the span before (0 for the first) to the end of the last ad-lib.
function adlibWindows(spans) {
  const out = [];
  for (let i = 0; i < spans.length; i++) {
    if (spans[i].sentence !== null) continue;
    let j = i;
    while (j + 1 < spans.length && spans[j + 1].sentence === null) j++;
    out.push({ from: i > 0 ? spans[i - 1].end : 0, to: spans[j].end });
    i = j;
  }
  return out;
}

// track: the cursor's moves [{ t, word }] in time order (the cursor is at word 0 before the
// first). spans: what the audio says when [{ start, end, sentence }] (sentence null = ad-lib),
// each starting at its speech onset. adlibMoves: the moves inside an ad-lib window that land more
// than ADLIB_MAX words from the word held when the window began (so a creeping cursor counts), or
// more than ADLIB_MAX words from the move before.
function score({ track, spans, wordSentence: ws, lag = LAG, step = 0.1 }) {
  const wordAt = cursor(track);
  const scripted = spans.filter((s) => s.sentence !== null);
  const windows = adlibWindows(spans).map((w) => ({ ...w, held: wordAt(w.from) }));
  // Sentences spoken in [t - lag, t], plus the most recent one (for gaps and ad-libs).
  const spokenNear = (t) => {
    const near = scripted.filter((o) => o.start <= t + EPS && o.end >= t - lag - EPS).map((o) => o.sentence);
    let recent = scripted.length ? scripted[0].sentence : null;
    for (const sp of scripted) if (sp.start <= t + EPS) recent = sp.sentence;
    if (recent !== null) near.push(recent);
    return near;
  };

  const all = samples(track, spans, ws, lag, step);
  const on = all.filter((s) => s.on).length;

  let prev = 0;
  let falseJumps = 0;
  let adlibMoves = 0;
  for (const p of track) {
    if (!spokenNear(p.t).some((s) => Math.abs(ws[p.word] - s) <= 1)) falseJumps++;
    const w = windows.find((x) => p.t > x.from + EPS && p.t < x.to);
    if (w && (Math.abs(p.word - w.held) > ADLIB_MAX || Math.abs(p.word - prev) > ADLIB_MAX)) adlibMoves++;
    prev = p.word;
  }

  // Skip and ad-lib: until the cursor is on the span's sentence. Repeat: until the cursor first
  // moves back onto the repeated sentence.
  const ev = eventSpan(spans);
  let recoverSec = null;
  if (ev && ev.kind === 'repeat') {
    let before = wordAt(ev.span.start);
    for (const q of track) {
      if (q.t <= ev.span.start + EPS) continue;
      if (q.word < before && ws[q.word] === ev.span.sentence) { recoverSec = q.t - ev.span.start; break; }
      before = q.word;
    }
  } else if (ev) {
    if (ws[wordAt(ev.span.start)] === ev.span.sentence) recoverSec = 0;
    else {
      const q = track.find((x) => x.t > ev.span.start + EPS && ws[x.word] === ev.span.sentence);
      if (q) recoverSec = q.t - ev.span.start;
    }
  }

  return { onRatio: all.length ? on / all.length : null, falseJumps, adlibMoves, recoverSec };
}

// ---- engine limits ----

// Engine events (partials and finals) with from <= t <= to.
function eventsBetween(eventTimes, from, to) {
  return eventTimes.filter((t) => t >= from - EPS && t <= to + EPS).length;
}

// onRatio over the samples where the engine had said something within the last `lag` seconds.
// A sample after a longer silence is left out: no aligner could have moved for it. gaps are the
// event-free stretches longer than lag that left samples out; excluded is the share of speech
// samples left out.
function quietOnRatio({ track, spans, wordSentence: ws, eventTimes, lag = LAG, step = 0.1 }) {
  const times = [...eventTimes].sort((a, b) => a - b);
  const scripted = spans.filter((s) => s.sentence !== null);
  const end = scripted.length ? Math.max(...scripted.map((s) => s.end)) : 0;
  const bounds = [0, ...times, Math.max(end, times.length ? times[times.length - 1] : 0)];
  const lastBefore = (t) => {
    let e = 0;
    for (const x of times) { if (x <= t + EPS) e = x; else break; }
    return e;
  };
  const kept = [];
  const quiet = [];
  for (const s of samples(track, spans, ws, lag, step)) (s.t - lastBefore(s.t) > lag + EPS ? quiet : kept).push(s);
  const gaps = [];
  for (let i = 0; i < bounds.length - 1; i++) {
    const from = bounds[i];
    const to = bounds[i + 1];
    if (to - from > lag + EPS && quiet.some((s) => s.t > from + lag + EPS && s.t < to + EPS)) gaps.push({ from, to });
  }
  const all = kept.length + quiet.length;
  return { onRatio: kept.length ? kept.filter((s) => s.on).length / kept.length : null, gaps, excluded: all ? quiet.length / all : 0 };
}

// ---- gates ----

const MIN_ON = 0.9;
const MAX_RECOVER = 4;
const MAX_EXCLUDED = 0.1; // an onRatio engine limit may leave out at most this share of speech
const sec = (x) => x.toFixed(2);

// One gate: PASS when ok; a miss is an ENGINE LIMIT when engineEvidence says the engine emitted
// nothing in the deciding window, a KNOWN LIMIT when a ruled entry (spec section 6) has a ceiling
// the value stays within, and otherwise a FAIL.
function gate({ name, value, rule, ok, engineEvidence = null, known = null }) {
  const g = { name, value, rule };
  if (ok) return { ...g, status: 'PASS' };
  if (engineEvidence) return { ...g, status: 'ENGINE LIMIT', evidence: engineEvidence };
  if (known && typeof value === 'number' && value <= known.ceiling) {
    return { ...g, status: 'KNOWN LIMIT', evidence: `${+value.toFixed(3)} within ceiling ${known.ceiling}: ${known.reason}` };
  }
  return { ...g, status: 'FAIL' };
}

// The gates of one scenario. eventTimes: when the engine emitted partials and finals. known: the
// ruled known limits for this model, language and scenario ([{ metric, ceiling, reason }]); a
// ceiling is the largest value allowed, so only recoverSec takes one.
function scenarioGates({ kind, metrics: m, track, spans, wordSentence: ws, eventTimes, known = [] }) {
  const knownFor = (metric) => known.find((k) => k.metric === metric) || null;
  const g = [];
  if (kind === 'straight') {
    const ok = m.onRatio !== null && m.onRatio >= MIN_ON;
    let engineEvidence = null;
    if (!ok) {
      // Only a short dropout can excuse a miss: an engine that goes quiet for good is a FAIL.
      const q = quietOnRatio({ track, spans, wordSentence: ws, eventTimes });
      if (q.gaps.length && q.onRatio !== null && q.onRatio >= MIN_ON && q.excluded <= MAX_EXCLUDED + EPS) {
        const where = q.gaps.map((w) => `${sec(w.from)}-${sec(w.to)} s`).join(', ');
        engineEvidence = `no engine events in ${where}; onRatio ${q.onRatio.toFixed(3)} without the samples after ${LAG} s of silence, `
          + `${(q.excluded * 100).toFixed(1)}% of speech samples left out (cap ${MAX_EXCLUDED * 100}%)`;
      }
    }
    g.push(gate({ name: 'onRatio', value: m.onRatio, rule: '>= 0.90', ok, engineEvidence }));
  } else {
    const ok = m.recoverSec !== null && m.recoverSec <= MAX_RECOVER;
    let engineEvidence = null;
    const ev = eventSpan(spans);
    if (!ok && ev) {
      const from = ev.span.start;
      const to = from + MAX_RECOVER;
      if (eventsBetween(eventTimes, from, to) === 0) engineEvidence = `no engine events in ${sec(from)}-${sec(to)} s`;
    }
    g.push(gate({ name: 'recoverSec', value: m.recoverSec, rule: '<= 4', ok, engineEvidence, known: knownFor('recoverSec') }));
  }
  g.push(gate({ name: 'adlibMoves', value: m.adlibMoves, rule: '=== 0', ok: m.adlibMoves === 0 }));
  g.push(gate({ name: 'falseJumps', value: m.falseJumps, rule: '=== 0', ok: m.falseJumps === 0 }));
  return g;
}

// FAIL if any gate fails, else the first limit found, else PASS. Only FAIL fails a run.
function statusOf(gates) {
  for (const s of ['FAIL', 'ENGINE LIMIT', 'KNOWN LIMIT']) if (gates.some((g) => g.status === s)) return s;
  return 'PASS';
}

const QUARTERS = [25, 50, 75, 95];
const QUARTER_SLACK = 15; // s

// The show recording (real speech, no sentence timings): the cursor reaches 95% of the script,
// never steps back more than 3 words, and reaches each quarter (25, 50, 75 and 95% of the script)
// no later than that share of the audio plus 15 s, so a cursor that sticks and then jumps near the
// end fails. track: [{ t, word }]; words: the script's word count.
function showGates({ track, words, audioSec }) {
  let highest = 0;
  let maxBack = 0;
  let prev = 0;
  for (const p of track) {
    highest = Math.max(highest, p.word);
    maxBack = Math.max(maxBack, prev - p.word);
    prev = p.word;
  }
  const reached = words ? highest / words : 0;
  const gates = [
    gate({ name: 'reached', value: reached, rule: '>= 0.95', ok: reached >= 0.95 }),
    gate({ name: 'maxBack', value: maxBack, rule: '<= 3', ok: maxBack <= 3 }),
  ];
  const quarters = {};
  for (const q of QUARTERS) {
    const p = words ? track.find((x) => x.word / words >= q / 100 - EPS) : null;
    const t = p ? p.t : null;
    const due = (q / 100) * audioSec + QUARTER_SLACK;
    quarters[q] = t;
    gates.push(gate({ name: 'reach' + q, value: t, rule: `<= ${sec(due)} s`, ok: t !== null && t <= due + EPS }));
  }
  return { metrics: { reached, maxBack, highest, words, quarters }, gates };
}

module.exports = {
  buildScenario, wordSentence, score, speechOnset, eventSpan, distinctRefs, eventsBetween, quietOnRatio,
  gate, scenarioGates, statusOf, showGates, LAG,
};
