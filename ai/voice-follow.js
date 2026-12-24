'use strict';
// Voice follow in the control window (globalThis.LtVoiceFollow). While AI listens in prompter
// mode, heard speech is matched to the script (follow-session.js) and the output is told which
// word the presenter is at; the output owns the scrolling. Shows the Follow toggle and status in
// the pitch bar, and marks the word in the inline prompter editor with the CSS Custom Highlight
// API, so the editor's DOM is never changed. Only the operator sees any of it. begin arms the
// output's word layout and end disarms it, so typed prompter mode measures nothing.
// Classic script loaded after ai/follow-session.js. ai-controller.js calls begin, hear and end;
// control.js calls setSpeed (pitch slider, MIDI, Stop) and toggle (the toggleFollow action).
(function () {
  const REBUILD_MS = 200;     // script edits settle this long before the words are rebuilt
  const REBUILD_MAX_MS = 600; // ...but while typing goes on, rebuilt at most this long after the first change
  const STATUS_MS = 250;      // 'holding' depends on time, so the status line is refreshed
  const REARM_MS = 1000;      // while the output doesn't report, the arm is sent again this often
  const HIGHLIGHT = 'lt-follow';
  const STATUS = {
    following:   ['עוקב אחרי הדובר', 'Following the speaker', 'ok'],
    holding:     ['לא מזהה את הטקסט, ממתין', 'Not in the script, holding', 'warn'],
    paused:      ['מושהה, שליטה ידנית', 'Paused, manual control', 'paused'],
    off:         ['כבוי', 'Off', 'off'],
    'no-output': ['מסך הטלפרומפטר לא מגיב', 'Prompter screen not responding', 'warn'],
  };
  const OBSERVE = { childList: true, subtree: true, characterData: true };
  const api = window.electronAPI || {};
  const doc = document.getElementById('virtual-doc');
  const inline = document.getElementById('prompter-inline-editor');
  const bar = document.getElementById('follow-bar');
  const btn = document.getElementById('btn-follow');
  const statusEl = document.getElementById('follow-status');

  let session = null;
  let norms = [];
  let editorWords = null; // domWords of the inline editor; dropped whenever it changes
  let rebuildTimer = null;
  let firstChangeAt = null; // when the edits waiting for a rebuild began
  let armedAt = 0;        // when the arm was last sent to the output
  let stale = false;      // the script changed and its words aren't rebuilt yet
  let held = null;        // a target held back meanwhile: its word number may be about to change
  let statusTimer = null;
  let shownStatus = '';
  let shownWord;
  const reported = new Set(); // log each kind of failure once per session

  // Voice follow must never take the operator's controls down with it.
  function guard(what, fn) {
    try { return fn(); } catch (err) {
      if (!reported.has(what)) { reported.add(what); console.error('[voice-follow] ' + what + ' failed', err); }
      return undefined;
    }
  }

  const scriptNorms = () => (doc ? LtFollowWords.domWords(doc).map((w) => w.norm) : []);
  const sameList = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

  function pair(he, en) {
    const h = document.createElement('span');
    h.className = 'lang-he';
    h.dir = 'rtl';
    h.textContent = he;
    const e = document.createElement('span');
    e.className = 'lang-en';
    e.dataset.enOrig = en; // lets setLang() re-translate it
    e.textContent = typeof t === 'function' ? t(en) : en;
    return [h, e];
  }

  function renderStatus(st) {
    const s = STATUS[st] || STATUS.off;
    if (statusEl) {
      statusEl.className = 'follow-status follow-' + s[2];
      statusEl.replaceChildren(...pair(s[0], s[1]));
    }
    if (btn) {
      btn.classList.toggle('active', st !== 'off');
      btn.setAttribute('aria-pressed', st !== 'off' ? 'true' : 'false');
    }
  }

  function clearHighlight() {
    if (window.CSS && CSS.highlights) CSS.highlights.delete(HIGHLIGHT);
  }

  // The word in the inline editor at the same number as in the script.
  function paintWord(word) {
    if (!window.CSS || !CSS.highlights || typeof Highlight === 'undefined' || !inline) return;
    if (word === null || word === undefined) { clearHighlight(); return; }
    if (!editorWords) editorWords = LtFollowWords.domWords(inline);
    const w = editorWords[word];
    if (!w || !w.ranges.length) { clearHighlight(); return; }
    const first = w.ranges[0];
    const last = w.ranges[w.ranges.length - 1];
    const range = document.createRange();
    try {
      range.setStart(first.node, first.start);
      range.setEnd(last.node, last.end);
    } catch (_) { // the editor changed under the cached words
      editorWords = null;
      clearHighlight();
      return;
    }
    CSS.highlights.set(HIGHLIGHT, new Highlight(range));
  }

  // The output measures its word layout and reports follow state only while armed.
  function arm(on) {
    armedAt = Date.now();
    if (api.sendPrompterFollow) api.sendPrompterFollow({ arm: on });
  }

  function refresh(force) {
    if (!session) return;
    const st = session.status();
    if (force || st !== shownStatus) { shownStatus = st; renderStatus(st); }
    const word = session.word();
    if (force || word !== shownWord) { shownWord = word; paintWord(word); }
    // An output that reloaded lost the arm; this is cheap and a no-op for an armed output.
    if (st === 'no-output' && Date.now() - armedAt >= REARM_MS) arm(true);
  }

  function send(msg) {
    if (msg.on && stale) { held = msg; return; }
    held = null;
    if (api.sendPrompterFollow) api.sendPrompterFollow(msg);
  }

  function rebuildWords() {
    rebuildTimer = null;
    firstChangeAt = null;
    if (!session) return;
    const next = scriptNorms();
    const keep = held;
    stale = false;
    held = null;
    editorWords = null;
    if (!sameList(next, norms)) { norms = next; session.setWords(norms); }
    else if (keep) send(keep); // same words, so the held target is still right
    refresh(true);
  }

  // Rebuilt REBUILD_MS after the last change, or REBUILD_MAX_MS after the first one, whichever
  // comes first, so following doesn't freeze while the operator keeps typing.
  function scriptChanged() {
    if (!session) return;
    stale = true;
    const now = Date.now();
    if (firstChangeAt === null) firstChangeAt = now;
    clearTimeout(rebuildTimer);
    const wait = Math.max(0, Math.min(REBUILD_MS, firstChangeAt + REBUILD_MAX_MS - now));
    rebuildTimer = setTimeout(() => guard('rebuild', rebuildWords), wait);
  }

  const docObserver = new MutationObserver(() => guard('observe', scriptChanged));
  const inlineObserver = new MutationObserver(() => guard('observe', () => { editorWords = null; scriptChanged(); }));

  // Registered once (the preload adds a listener on every call).
  if (api.onFollowState) {
    api.onFollowState((st) => {
      if (session) guard('state', () => { session.outputState(st); refresh(false); });
    });
  }
  if (btn) btn.addEventListener('click', () => toggle());

  function end() {
    clearTimeout(rebuildTimer);
    rebuildTimer = null;
    firstChangeAt = null;
    stale = false;
    held = null;
    clearInterval(statusTimer);
    statusTimer = null;
    docObserver.disconnect();
    inlineObserver.disconnect();
    const s = session;
    session = null;
    editorWords = null;
    norms = [];
    if (bar) bar.hidden = true;
    clearHighlight();
    // The output stops following and the script stays where it is; then it stops measuring.
    if (s) {
      guard('end', () => s.setEnabled(false));
      guard('disarm', () => arm(false));
    }
  }

  function begin(opts) {
    end();
    reported.clear();
    guard('arm', () => arm(true));
    session = LtFollowSession.createFollowSession({
      send,
      now: () => Date.now(),
      alignOpts: { lang: opts && opts.language },
    });
    norms = scriptNorms();
    session.setWords(norms);
    if (typeof _prompterScrollSpeed === 'number') session.setSpeed(_prompterScrollSpeed);
    shownStatus = '';
    shownWord = undefined;
    if (doc) docObserver.observe(doc, OBSERVE);
    if (inline) inlineObserver.observe(inline, OBSERVE);
    if (bar) bar.hidden = false;
    statusTimer = setInterval(() => guard('status', () => refresh(false)), STATUS_MS);
    refresh(true);
  }

  function hear(text, isFinal) {
    if (!session) return;
    guard('hear', () => { session.hear(text, isFinal); refresh(false); });
  }

  function toggle() {
    if (!session) return;
    guard('toggle', () => {
      session.setEnabled(session.status() === 'off');
      refresh(true);
    });
  }

  function setSpeed(v) {
    if (!session) return;
    guard('speed', () => { session.setSpeed(v); refresh(false); });
  }

  globalThis.LtVoiceFollow = {
    begin,
    hear,
    end,
    toggle,
    setSpeed,
    isActive: () => !!session,
    status: () => (session ? session.status() : null),
    word: () => (session ? session.word() : null),
  };
})();
