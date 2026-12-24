'use strict';
// Voice follow session, control side: feeds heard speech to the aligner and decides when to tell
// the output which word the presenter is at. The operator always wins: nothing is sent while the
// speed is not 0 or follow is off, and every manual move re-anchors at the output's reading-line
// word. Pure (no DOM, no timers). UMD: module.exports in Node, globalThis.LtFollowSession in the
// browser (where follow-words.js and follow-align.js load first).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./follow-align'), require('./follow-words'));
  else root.LtFollowSession = factory(root.LtFollowAlign, root.LtFollowWords);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Align, Words) {
  const HOLDING_MS = 3000; // heard speech with no accepted match for this long reads as holding
  const STALE_MS = 1000;   // the output reports at 10 Hz; a report this old means it isn't responding

  // send(msg): { on, word, seq } to the output. now(): ms clock. alignOpts: passed to createAligner.
  function createFollowSession({ send, now, alignOpts } = {}) {
    const clock = typeof now === 'function' ? now : () => Date.now();
    let norms = [];
    let aligner = Align.createAligner(norms, alignOpts);
    let enabled = true;
    let speed = 0;
    let out = null;        // the output's last report { word, manualSeq, words, ok }
    let outAt = null;      // when it arrived
    let sent = null;       // the last { word, seq } sent with on: true
    let unmatchedSince = null; // first heard speech since the last accepted match
    let inflight = 0;      // words of the phrase being heard (its latest partial); 0 after a final

    const seq = () => (out ? out.manualSeq : null);
    const countsAgree = () => !!out && out.words === norms.length;
    const canSend = () => enabled && speed === 0 && countsAgree();
    const hasSpeech = (text) => /[\p{L}\p{N}]/u.test(String(text || ''));

    // Partials are cumulative, so the words already heard of the phrase in flight are a barrier:
    // they were spoken before this re-anchor and must not drag the script back.
    function anchorAtReport() {
      unmatchedSince = null;
      if (out && Number.isInteger(out.word) && norms.length) aligner.anchor(out.word, inflight);
    }

    function sendWord(word) {
      if (word === null || word === undefined) return;
      if (sent && sent.word === word && sent.seq === seq()) return;
      sent = { word, seq: seq() };
      send({ on: true, word, seq: sent.seq });
    }

    function setWords(list) {
      const next = Array.isArray(list) ? list.slice() : [];
      norms = next;
      aligner = Align.createAligner(norms, alignOpts);
      sent = null;
      anchorAtReport();
    }

    function hear(text, isFinal) {
      // Every event counts toward the phrase in flight, even while nothing may move.
      inflight = isFinal ? 0 : Words.tokenize(String(text || '')).length;
      if (!enabled || speed !== 0) { // listening goes on, nothing moves
        aligner.note(text, isFinal);
        return null;
      }
      const r = aligner.hear(text, isFinal);
      if (r.kind === 'hold') {
        if (unmatchedSince === null && hasSpeech(text)) unmatchedSince = clock();
        return r;
      }
      unmatchedSince = null;
      if (canSend()) sendWord(r.word);
      return r;
    }

    function outputState(st) {
      if (!st) return;
      const before = out;
      const agreedBefore = countsAgree();
      out = { word: st.word, manualSeq: st.manualSeq, words: st.words, ok: st.ok !== false };
      outAt = clock();
      if (speed !== 0) return;
      const moved = !before || before.manualSeq !== out.manualSeq;
      // After an edit the output's word numbers are the new script's only once its count matches.
      if (moved || (!agreedBefore && countsAgree())) anchorAtReport();
    }

    function setSpeed(v) {
      const was = speed;
      speed = Number(v) || 0;
      if (was !== 0 && speed === 0) anchorAtReport();
    }

    function setEnabled(on) {
      on = !!on;
      if (on === enabled) return;
      enabled = on;
      if (!on) {
        sent = null;
        unmatchedSince = null;
        send({ on: false, word: null, seq: seq() });
        return;
      }
      anchorAtReport();
      if (canSend()) sendWord(aligner.position());
    }

    function status() {
      if (!enabled) return 'off';
      if (speed !== 0) return 'paused';
      // No report yet, reports that stopped (output closed or not in prompter mode), or an output
      // whose follow code broke: following can't work, whatever is heard.
      if (!out || !out.ok || clock() - outAt > STALE_MS) return 'no-output';
      if (!countsAgree()) return 'holding';
      if (unmatchedSince !== null && clock() - unmatchedSince >= HOLDING_MS) return 'holding';
      return 'following';
    }

    function word() {
      return enabled && norms.length ? aligner.position() : null;
    }

    return { setWords, hear, outputState, setSpeed, setEnabled, status, word };
  }

  return { createFollowSession, HOLDING_MS, STALE_MS };
});
