'use strict';
// AI captions controller (globalThis.LtAi): Start/Stop, engine events -> composer -> editor and
// output, session log, the toolbar badge, Hide and Clear, status line, the no-audio watch, and
// the idle input preview (meter only) whose capture Start takes over (capture queue: ai-capture.js).
// Classic script loaded after control.js; uses its globals (editor, settings, sendOverlay,
// _outputTextWidth, _lineMaxWidth, addLogEntry, livePageIndex, updateNavUI, clearDisplay,
// broadcastToEditWindow, t).
// ai-panel.js owns the tab's DOM and hands this file a view through LtAi.attachView().
(function () {
  const api = window.electronAPI.ai;
  const RENDER_MS = 100;       // at most one render per 100 ms
  const TICK_MS = 1000;        // status refresh, no-audio count and re-wrap check
  const SILENCE_PEAK = 0.001;
  const NO_AUDIO_MS = 10000;
  const STOP_WAIT_MS = 1000;   // wait this long for the engine's 'stopped' (and its last final)
  const NOTICE_MS = 3000;      // a refused action's reason stays on the badge and status line

  const MSG = {
    starting:   ['מתחיל…', 'Starting…'],
    builtin:    ['מאזין, מנוע לא מקוון', 'Listening, offline engine'],
    soniox:     ['מאזין, Soniox', 'Listening, Soniox'],
    restarting: ['המנוע מופעל מחדש', 'Engine restarting'],
    fallback:   ['המנוע המקוון נותק, עבר ללא מקוון', 'Online engine lost, switched to offline'],
    behind:     ['המנוע מדביק פיגור', 'Engine catching up'],
    ended:      ['כניסת השמע נותקה', 'Audio input disconnected'],
  };
  const ON_AIR = ['AI בשידור', 'AI ON AIR'];
  const HIDDEN = ['AI מוסתר', 'AI HIDDEN'];
  // Badge warnings (R18), short so the toolbar keeps its layout
  const WARN = {
    noAudio:    ['AI · אין קול ', 'AI · NO AUDIO '], // + m:ss of silence
    restarting: ['AI · מופעל מחדש', 'AI · RESTARTING'],
    fallback:   ['AI · לא מקוון', 'AI · OFFLINE'],
    behind:     ['AI · מדביק פיגור', 'AI · CATCHING UP'],
  };
  const STOPPED = ['AI נעצר: ', 'AI STOPPED: ']; // + reason
  const BADGE_CLASSES = ['ai-onair-warn', 'ai-onair-hidden', 'ai-onair-stopped'];

  let state = 'idle';        // idle | starting | running | stopping
  let busy = null;           // the Start or Stop in progress
  let stopAfterStart = false;
  let view = null;
  let composer = null;
  let pushing = false;       // audio goes to the engine only while a run owns the capture
  let previewWanted = false; // the AI tab is visible
  let previewIssue = false;  // sticky came from the preview, so a working preview clears it
  let engineState = null;    // last engine status event
  let sticky = null;         // message that outlives the run (error, input lost)
  let lastSoundAt = 0;
  let tickTimer = null;
  let renderTimer = null;
  let lastRenderAt = 0;
  let lastHtml = '';
  let onStopped = null;
  let replacements = [];     // the corrections list of this run
  let gate = null;           // after Clear, holds the phrase in progress off screen
  let hidden = false;        // Hide holds the output blank until Hide is pressed again
  let hiddenAt = 0;
  let hiddenTimer = null;
  let notice = null;         // { msg, until }: why an action was refused
  let stoppedWhy = null;     // [he, en]: an error ended the run; on the badge until clicked
  let runRules = null;       // the language rules of this run
  let runEngine = null;      // the engine the operator started
  let prompterRun = false;   // started in prompter mode: voice follow, no captions
  const onAir = document.getElementById('ai-onair');
  const onAirHe = onAir && onAir.querySelector('.lang-he');
  const onAirEn = onAir && onAir.querySelector('.lang-en');

  function message(pair, tone) { return { he: pair[0], en: pair[1], tone }; }
  function errorMessage(he, en) { return { he: 'שגיאה: ' + he, en: 'Error: ' + en, tone: 'error', why: [he, en] }; }

  // What the run is doing, for the status line and the badge.
  function condition() {
    const s = engineState ? engineState.state : 'starting';
    if (state === 'running' && Date.now() - lastSoundAt >= NO_AUDIO_MS && s !== 'starting' && s !== 'restarting') return 'noAudio';
    // A crash restart after a fallback keeps the built-in engine (R16): still a fallback.
    if (s === 'listening' && runEngine === 'soniox' && engineState.engine === 'builtin') return 'fallback';
    return s;
  }

  function currentStatus() {
    if (sticky) return sticky;
    if (state === 'idle' || state === 'stopping') return null;
    if (notice && Date.now() < notice.until) return notice.msg;
    const s = condition();
    if (s === 'noAudio') {
      const n = Math.floor((Date.now() - lastSoundAt) / 1000);
      return { he: `אין קול כבר ${n} שניות`, en: `No audio for ${n} s`, tone: 'warn' };
    }
    switch (s) {
      case 'listening':  return message(engineState.engine === 'soniox' ? MSG.soniox : MSG.builtin, 'ok');
      case 'restarting': return message(MSG.restarting, 'warn');
      case 'fallback':   return message(MSG.fallback, 'warn');
      case 'behind':     return message(MSG.behind, 'warn');
      default:           return message(MSG.starting, 'ok');
    }
  }

  function updateUi() {
    updateOnAir();
    if (view) {
      view.setState(state);
      view.setStatus(currentStatus());
      if (state === 'idle') view.setLevel(0);
    }
  }

  // ── Toolbar badge, visible from any tab (R18): [class, he, en], or null to hide it. A refused
  // action's reason shows for NOTICE_MS, then HIDDEN (red), then warnings (amber), else ON AIR.
  // After an error-driven stop, a red STOPPED with the reason stays until clicked or Start. ──
  function badge() {
    if (state === 'idle') return stoppedWhy ? ['ai-onair-stopped', STOPPED[0] + stoppedWhy[0], STOPPED[1] + stoppedWhy[1]] : null;
    if (notice && Date.now() < notice.until) return ['ai-onair-warn', notice.msg.he, notice.msg.en];
    if (hidden) {
      const clock = ' ' + LtOnAir.formatElapsed(Date.now() - hiddenAt);
      return ['ai-onair-hidden', HIDDEN[0] + clock, HIDDEN[1] + clock];
    }
    const c = state === 'running' ? condition() : null;
    if (c === 'noAudio') {
      const clock = LtOnAir.formatElapsed(Date.now() - lastSoundAt);
      return ['ai-onair-warn', WARN.noAudio[0] + clock, WARN.noAudio[1] + clock];
    }
    if (WARN[c]) return ['ai-onair-warn', WARN[c][0], WARN[c][1]];
    return ['', ON_AIR[0], ON_AIR[1]];
  }

  function updateOnAir() {
    if (!onAir || !onAirHe || !onAirEn) return;
    const b = badge();
    onAir.hidden = !b;
    if (!b) return;
    const [cls, he, en] = b;
    BADGE_CLASSES.forEach((c) => onAir.classList.toggle(c, c === cls));
    onAir.title = cls === 'ai-onair-stopped' ? he + ' / ' + en : ''; // the reason in full if cut short
    onAirHe.textContent = he;
    onAirEn.dataset.enOrig = en; // lets setLang() restore it
    onAirEn.textContent = t(en);
  }

  if (onAir) onAir.addEventListener('click', () => {
    if (state === 'idle' && stoppedWhy) { stoppedWhy = null; updateOnAir(); }
  });

  // An error ended the run: keep its reason on the badge (an operator Stop clears it).
  function noteStopped(msg) {
    stoppedWhy = msg && msg.tone === 'error' ? (msg.why || [msg.he, msg.en]) : null;
  }

  // ── Hide: the output stays blank until Hide is pressed again (owner's decision, "in case
  // something happens with the audio input"); recognition, composer and log keep running. ──
  function hiddenTick() {
    updateOnAir();
    const ms = Date.now() - hiddenAt;
    hiddenTimer = setTimeout(hiddenTick, 1000 - (ms % 1000) + 10); // just past the next second
  }

  function setHidden(on) {
    if (hidden === on) return;
    hidden = on;
    clearTimeout(hiddenTimer);
    hiddenTimer = null;
    if (on) { hiddenAt = Date.now(); hiddenTick(); } else updateOnAir();
  }

  function toggleHidden() {
    if (state === 'idle' || prompterRun) return; // voice follow puts nothing on the output to hide
    setHidden(!hidden);
    sendOverlay(); // blank while hidden, the current lines again after
  }

  // ── Rendering ──
  function render() {
    if (!composer) return;
    lastRenderAt = Date.now();
    const html = LtComposer.linesToHtml(composer.lines());
    if (html === lastHtml) return;
    lastHtml = html;
    editor.innerHTML = html;
    editor.scrollTop = editor.scrollHeight;
    sendOverlay();
  }

  function scheduleRender() {
    if (renderTimer) return;
    const wait = Math.max(0, lastRenderAt + RENDER_MS - Date.now());
    renderTimer = setTimeout(() => { renderTimer = null; render(); }, wait);
  }

  function tick() {
    scheduleRender(); // picks up a font or output-width change while nobody speaks
    updateOnAir();    // the no-audio clock
    if (view) view.setStatus(currentStatus());
  }

  // ── Engine events (registered once; onEvent has no unsubscribe) ──
  api.onEvent((ev) => {
    if (!ev || state === 'idle') return;
    if (prompterRun && (ev.type === 'partial' || ev.type === 'final')) {
      follow('hear', ev.text, ev.type === 'final'); // speech only steers the prompter
      return;
    }
    if (ev.type === 'partial') {
      if (!composer || !gate.partial()) return; // after Clear, the rest of that phrase stays off
      if (composer.partial(ev.text, ev.pauseBefore)) scheduleRender();
    } else if (ev.type === 'final') {
      if (!composer) return;
      const show = gate.final(); // a held final is still logged: the log records what was said
      const text = show ? composer.final(ev.text, ev.pauseBefore) : LtComposer.cleanSegment(ev.text, replacements, runRules);
      if (text) addLogEntry(hidden ? '(hidden) ' + text : text);
      if (show) scheduleRender(); // also when null: a dropped final removes the visible partial
    } else if (ev.type === 'status') {
      onStatus(ev);
    }
  });

  function onStatus(ev) {
    if (ev.state === 'stopped') {
      if (onStopped) onStopped();
      return;
    }
    if (state === 'stopping') return;
    if (ev.state === 'error') {
      requestStop(errorMessage(ev.detail || 'engine error', ev.detail || 'engine error'));
      return;
    }
    engineState = ev;
    // The phrase held off screen by Clear will never finish after a crash or a fallback, so the
    // gate must not hold back the next real phrase.
    if ((ev.state === 'restarting' || ev.state === 'fallback') && gate) gate = LtOnAir.createPhraseGate();
    updateOnAir();
    if (view) view.setStatus(currentStatus());
  }

  // ── Audio: one capture (ai-capture.js), shared by the idle preview (meter only) and the run ──
  function onChunk({ samples, sampleRate, peak }) {
    if (pushing) {
      api.pushAudio(samples, sampleRate, Date.now());
      if (peak >= SILENCE_PEAK) lastSoundAt = Date.now();
    }
    if (view) view.setLevel(peak);
  }

  function onEnded() { // the input was lost (ai-capture.js has already let it go)
    if (state === 'starting' || state === 'running') requestStop(message(MSG.ended, 'error'));
    else previewFailed(message(MSG.ended, 'error'));
  }

  function captureError(err) {
    if (LtMicAccess.refusedByMac(err, navigator.platform)) return LtMicAccess.refusalMessage();
    if (err && err.name === 'TimeoutError') return errorMessage('כניסת השמע לא הגיבה', 'Audio input did not respond');
    const why = err && err.name ? ` (${err.name})` : '';
    return errorMessage('לא ניתן לפתוח את כניסת השמע' + why, 'Could not open the audio input' + why);
  }

  function previewFailed(msg) {
    sticky = msg;
    previewIssue = true;
    updateUi();
  }

  const input = LtAiCapture.createInput({
    onChunk,
    onEnded,
    setLevel: (peak) => { if (view) view.setLevel(peak); },
    isIdle: () => state === 'idle',
    previewDevice: () => (previewWanted && view ? view.getDeviceId() : null),
    previewResult(err) {
      if (state !== 'idle') return;
      if (err) previewFailed(captureError(err));
      else if (previewIssue) { sticky = null; previewIssue = false; updateUi(); }
    },
  });
  const syncPreview = input.syncPreview;

  // On reload or close, release the device.
  window.addEventListener('pagehide', () => { pushing = false; input.closeNow(); });

  // ── Start / Stop ──
  function namesConfig(text) {
    if (LtAiConfig.NAMES_MODE === 'replace') {
      const replacements = LtCorrections.parseCorrections(text);
      return { replacements, names: replacements.map((p) => p.shown).filter(Boolean) };
    }
    return { replacements: [], names: splitLines(text) };
  }

  // Voice follow (ai/voice-follow.js) steers the prompter in a prompter run. A failure there must
  // not break the run, Stop or the way back to idle.
  function follow(what, ...args) {
    try {
      if (typeof LtVoiceFollow !== 'undefined') LtVoiceFollow[what](...args);
    } catch (err) { console.error('[ai] voice follow ' + what + ' failed', err); }
  }

  function fail(msg) {
    state = 'idle';
    pushing = false;
    composer = null;
    engineState = null;
    onStopped = null;
    clearInterval(tickTimer);
    tickTimer = null;
    clearTimeout(renderTimer);
    renderTimer = null;
    if (prompterRun) follow('end'); // a prompter run never locked the editor
    else editor.contentEditable = 'true';
    sticky = msg;
    previewIssue = false;
    noteStopped(msg);
    if (hidden) { setHidden(false); clearDisplay(); } // the hide ends, the output stays blank (R14)
    updateUi();
    syncPreview();
  }

  // A throw anywhere in Start or Stop must not leave the operator locked out (read-only editor,
  // disabled button): back to idle with the reason, and make sure the engine is stopped.
  function crashed(what, err) {
    console.error('[ai] ' + what + ' failed', err);
    api.stop().catch(() => {});
    if (what === 'start') fail(errorMessage('ההפעלה נכשלה: ' + reason(err), 'Start failed: ' + reason(err)));
    else fail(errorMessage('העצירה נכשלה: ' + reason(err), 'Stop failed: ' + reason(err)));
  }

  function reason(err) { return (err && err.message) || String(err); }

  async function start() {
    if (!view) return;
    try { await startRun(); } catch (err) { crashed('start', err); }
  }

  async function stop() {
    try { await stopRun(); } catch (err) { crashed('stop', err); }
  }

  async function startRun() {
    const choice = view.getChoice();
    const engine = choice.engine;
    const deviceId = view.getDeviceId();
    sticky = null;
    previewIssue = false;
    stopAfterStart = false;
    engineState = null;
    notice = null;
    stoppedWhy = null;
    runEngine = engine;
    runRules = choice.rules;
    prompterRun = settings.outputMode === 'prompter'; // fixed for the run: mode switches are refused
    state = 'starting';
    updateUi();

    let check;
    try {
      check = await api.precheck(choice);
    } catch (err) {
      console.error('[ai] model check failed', err);
      return fail(errorMessage('בדיקת המודל נכשלה: ' + reason(err), 'Model check failed: ' + reason(err)));
    }
    if (!check || !check.ok) {
      const why = LtAiChoice.refusalText(check, 'Model files missing');
      return fail(errorMessage(why[0], why[1]));
    }

    const config = namesConfig(view.getNamesText());
    try {
      await input.open(deviceId); // reuses the preview capture on the same device
    } catch (err) {
      console.error('[ai] capture failed', err);
      return fail(captureError(err));
    }

    if (!prompterRun) { // voice follow writes no captions: the editor and the output stay as they are
      // Only now that the input works are the editor wiped and locked.
      replacements = config.replacements;
      composer = LtComposer.createComposer({ measure: _outputTextWidth, maxWidth: _lineMaxWidth, replacements, rules: choice.rules });
      gate = LtOnAir.createPhraseGate();
      lastHtml = '';
      livePageIndex = -1; // page browsing would hold the output on an old page
      updateNavUI();
      editor.innerHTML = '';
      editor.contentEditable = 'false';
      sendOverlay();
      broadcastToEditWindow(); // the detached edit window shows the wiped editor
    }
    lastSoundAt = Date.now();
    pushing = true;

    const res = await api.start({ engine, language: choice.language, modelId: choice.modelId, names: config.names }).catch((err) => {
      console.error('[ai] engine start failed', err);
      return { ok: false, error: reason(err) };
    });
    if (!res || !res.ok) {
      // A refusal here means something began between the precheck and Start (a download, say).
      const why = LtAiChoice.refusalText(res, 'engine failed to start');
      return fail(errorMessage(why[0], why[1]));
    }
    if (prompterRun) follow('begin', { language: choice.language }); // nothing goes to the session log
    else addLogEntry('(AI: ' + choice.label + ')');
    state = 'running';
    tickTimer = setInterval(tick, TICK_MS);
    updateUi();
    if (stopAfterStart) await stop();
  }

  async function stopRun() {
    state = 'stopping';
    pushing = false; // first, so no audio is pushed after stop
    if (prompterRun) follow('end'); // the script stays where it is, even if a last final comes
    if (!previewWanted) input.close(); // otherwise it carries on as the preview
    updateUi();
    clearInterval(tickTimer);
    tickTimer = null;
    const stopped = new Promise((resolve) => {
      const timer = setTimeout(resolve, STOP_WAIT_MS);
      onStopped = () => { clearTimeout(timer); resolve(); };
    });
    let stopError = null;
    try {
      await api.stop();
    } catch (err) {
      console.error('[ai] engine stop failed', err);
      stopError = errorMessage('עצירת המנוע נכשלה: ' + reason(err), 'Engine stop failed: ' + reason(err));
      onStopped(); // no 'stopped' will come
    }
    await stopped; // the engine flushes its last phrase as a final before 'stopped'
    onStopped = null;
    clearTimeout(renderTimer);
    renderTimer = null;
    if (!prompterRun) render();
    composer = null;
    engineState = null;
    if (!prompterRun) editor.contentEditable = 'true';
    state = 'idle';
    notice = null;
    const wasHidden = hidden;
    setHidden(false); // back in typed mode, where Hide works as it always has
    if (stopError) { sticky = stopError; previewIssue = false; }
    noteStopped(sticky); // an error-driven stop (or a failed one) keeps its reason on the badge
    if (!prompterRun) { // a prompter run left the editor, the output and the edit window alone
      placeCaretAtEnd(); // keeps the output on the newest lines once typing takes over
      // What was hidden may be garbage from a faulty input: keep it off air the way typed-mode
      // Hide does (blank until the next keystroke), rather than sending it at Stop (R14).
      if (wasHidden) clearDisplay(); else sendOverlay();
      broadcastToEditWindow(); // the detached edit window gets the AI text it will now edit
    }
    updateUi();
    syncPreview();
  }

  function placeCaretAtEnd() {
    editor.focus();
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  }

  function run(fn) {
    busy = fn().finally(() => { busy = null; });
    return busy;
  }

  // Error or lost input: stop, but keep the reason on the status line.
  function requestStop(msg) {
    sticky = msg;
    if (state === 'starting') { stopAfterStart = true; return; }
    if (state === 'running' && !busy) run(stop);
    else updateUi();
  }

  function toggle() {
    if (state === 'starting') stopAfterStart = true; // Stop from a key or MIDI while starting
    if (busy) return busy;
    return run(state === 'idle' ? start : stop);
  }

  // Clear wipes the composer, the editor and the output, and ends any hide. Captions continue
  // from the next phrase.
  function clear() {
    if (prompterRun && state !== 'idle') return; // voice follow has no captions to clear
    if (composer) composer.clear();
    if (gate) gate.clear();
    setHidden(false);
    lastHtml = '';
    editor.innerHTML = '';
    sendOverlay();
  }

  // Shows why an action was refused while AI runs, on the badge (any tab) and the status line.
  function showNotice(he, en) {
    notice = { msg: { he, en, tone: 'warn' }, until: Date.now() + NOTICE_MS };
    updateOnAir();
    if (view) view.setStatus(currentStatus());
    setTimeout(() => { updateOnAir(); if (view) view.setStatus(currentStatus()); }, NOTICE_MS + 50);
  }

  function splitLines(text) {
    return String(text || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  }

  globalThis.LtAi = {
    isRunning: () => state !== 'idle',
    isPrompterRun: () => state !== 'idle' && prompterRun, // voice follow: the script stays editable
    isHidden: () => hidden,
    openPhrase: () => (composer ? composer.openPhrase() : ''), // being said now, not in the session log yet
    toggleHidden,
    clear,
    toggle,
    notice: showNotice,
    getNames: () => (view ? splitLines(view.getNamesText()) : []),
    setNames(names) {
      if (view) view.setNamesText((Array.isArray(names) ? names : []).map(String).join('\n'));
    },
    // ai-panel.js: { getEngine, getChoice (-> { engine, language, modelId, rules, label }), getDeviceId, getNamesText, setNamesText, setState, setStatus, setLevel }
    attachView(v) { view = v; updateUi(); },
    // ai-panel.js: the AI tab was shown or hidden, or the input device changed.
    setPreview(visible) { previewWanted = !!visible; return syncPreview(); },
  };
})();
