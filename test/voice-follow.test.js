'use strict';
// ai/voice-follow.js, the control-window glue, run in a vm with the real word, aligner and
// session modules, a fake DOM, fake timers and a fake electronAPI.
const test = require('node:test');
const assert = require('node:assert');
const { loadScripts, pairText } = require('./fake-dom');

const IDS = ['virtual-doc', 'prompter-inline-editor', 'follow-bar', 'btn-follow', 'follow-status'];

function setup() {
  const sent = [];
  const observers = [];
  let onState = null;
  let env = null;
  const electronAPI = {
    sendPrompterFollow: (m) => sent.push(JSON.parse(JSON.stringify(m))),
    onFollowState: (cb) => { onState = cb; },
  };
  class MutationObserver {
    constructor(cb) { this.cb = cb; this.on = false; observers.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  }
  env = loadScripts(['ai/follow-words.js', 'ai/follow-align.js', 'ai/follow-session.js', 'ai/voice-follow.js'], {
    ids: IDS,
    globals: { electronAPI, MutationObserver, Date: { now: () => env.clock.now } },
  });
  const { ctx, clock, document } = env;
  let script = ['alpha', 'bravo', 'charlie', 'delta'];
  ctx.LtFollowWords.domWords = (root) => (root === document.getElementById('virtual-doc') ? script.map((norm) => ({ norm, ranges: [] })) : []);
  const rebuilds = []; // when the session got new words, after begin
  const realCreate = ctx.LtFollowSession.createFollowSession;
  ctx.LtFollowSession.createFollowSession = (opts) => {
    const s = realCreate(opts);
    const setWords = s.setWords;
    s.setWords = (list) => { rebuilds.push(clock.now); return setWords(list); };
    return s;
  };
  return {
    vf: ctx.LtVoiceFollow,
    clock,
    sent,
    rebuilds,
    status: () => pairText(document.getElementById('follow-status')),
    statusClass: () => document.getElementById('follow-status').className,
    report: (st) => onState(st),
    words: () => script.length,
    edit: () => { script = script.concat('word' + script.length); for (const o of observers) if (o.on) o.cb([]); },
  };
}

test('a script edit rebuilds the words 200 ms after typing pauses, and at most 600 ms after it starts', () => {
  const t = setup();
  t.vf.begin({ language: 'en' });
  assert.deepStrictEqual(t.rebuilds, [0]);
  t.rebuilds.length = 0;
  // Typing: a change every 150 ms from 0 to 1050 ms.
  for (let at = 0; at <= 1050; at += 150) {
    t.clock.tick(at - t.clock.now);
    t.edit();
  }
  t.clock.tick(1199 - t.clock.now);
  assert.deepStrictEqual(t.rebuilds, [600]);
  t.clock.tick(1);
  assert.deepStrictEqual(t.rebuilds, [600, 1200]);
  t.clock.tick(800);
  assert.deepStrictEqual(t.rebuilds, [600, 1200]); // nothing changed since
  // One edit on its own: rebuilt 200 ms later, as before.
  t.edit();
  t.clock.tick(199);
  assert.deepStrictEqual(t.rebuilds, [600, 1200]);
  t.clock.tick(1);
  assert.deepStrictEqual(t.rebuilds, [600, 1200, 2200]);
  t.vf.end();
});

test('begin arms the output layout and end disarms it after follow is off', () => {
  const t = setup();
  t.vf.begin({ language: 'en' });
  assert.deepStrictEqual(t.sent, [{ arm: true }]);
  t.report({ ok: true, word: 0, manualSeq: 0, words: t.words() });
  t.vf.end();
  assert.deepStrictEqual(t.sent.slice(1), [{ on: false, word: null, seq: 0 }, { arm: false }]);
  t.clock.tick(5000);
  assert.strictEqual(t.sent.length, 3); // nothing more once the run is over
});

test('the status says the prompter screen is not responding when the output does not report', () => {
  const t = setup();
  t.vf.begin({ language: 'en' });
  assert.deepStrictEqual(t.status(), ['מסך הטלפרומפטר לא מגיב', 'Prompter screen not responding']);
  assert.strictEqual(t.statusClass(), 'follow-status follow-warn');
  t.report({ ok: true, word: 0, manualSeq: 0, words: t.words() });
  assert.deepStrictEqual(t.status(), ['עוקב אחרי הדובר', 'Following the speaker']);
  // The reports stop (the output was closed): within the next status refresh after 1 s.
  t.clock.tick(1250);
  assert.deepStrictEqual(t.status(), ['מסך הטלפרומפטר לא מגיב', 'Prompter screen not responding']);
  // The output's follow code broke.
  t.report({ ok: true, word: 0, manualSeq: 0, words: t.words() });
  t.report({ ok: false, word: null, manualSeq: 0, words: 0 });
  assert.deepStrictEqual(t.status(), ['מסך הטלפרומפטר לא מגיב', 'Prompter screen not responding']);
  t.vf.end();
});

test('while the output does not report, the arm is sent again once a second', () => {
  const t = setup();
  t.vf.begin({ language: 'en' });
  t.clock.tick(2100);
  assert.deepStrictEqual(t.sent, [{ arm: true }, { arm: true }, { arm: true }]);
  t.report({ ok: true, word: 0, manualSeq: 0, words: t.words() });
  const n = t.sent.length;
  for (let i = 0; i < 20; i++) { t.clock.tick(100); t.report({ ok: true, word: 0, manualSeq: 0, words: t.words() }); }
  assert.strictEqual(t.sent.length, n); // reports arrive: no more arms
  t.vf.end();
});
