'use strict';
// The "Offline languages" panel: one section per language, a row per model with its facts and
// Download / Cancel / Update / Remove / Check speed. Classic script; exposes LtModelsPanel.open(code).
(function () {
  const api = window.electronAPI;
  const modal = document.getElementById('models-modal');
  const body = document.getElementById('models-body');
  const notice = document.getElementById('models-notice');
  const closeBtn = document.getElementById('models-close');
  if (!api || !api.models || !modal) return;

  const TIER = { light: ['קל', 'Light'], accurate: ['מדויק', 'Accurate'] };
  const SPEED_TEXT = {
    fits: ['מתאים למחשב זה', 'fits this computer'],
    tight: ['על הגבול במחשב זה', 'tight on this computer'],
    slow: ['איטי מדי לשידור חי במחשב זה', 'too slow for a live show on this computer'],
    unknown: ['המהירות טרם נבדקה', 'speed not checked yet'],
  };
  const BUTTON_TEXT = {
    download: ['הורדה', 'Download'], cancel: ['ביטול', 'Cancel'], update: ['עדכון', 'Update'],
    remove: ['הסרה', 'Remove'], check: ['בדיקת מהירות', 'Check speed'],
  };
  const S = {
    running: ['לא זמין בזמן שהכתוביות פועלות', 'Not available while captions run'],
    listError: ['לא ניתן להתחבר ל-OnQue כדי להציג שפות נוספות', "Couldn't reach OnQue to list more languages"],
    onlineOnly: ['מקוון בלבד בינתיים', 'Online only for now'],
    installed: ['✓ מותקן', '✓ Installed'],
    update: ['יש עדכון', 'Update available'],
    checking: ['בודק מהירות…', 'Checking speed…'],
    verifying: ['בודק את הקבצים…', 'Checking files…'],
    noPunct: ['ללא פיסוק', 'no punctuation'],
    real: ['נבדק בשידור אמיתי', 'tested on a real show'],
    newer: ['דורש גרסה חדשה יותר של LiveText', 'Needs a newer LiveText'],
    missing: ['קבצי המודל חסרים, יש להוריד שוב', 'Model files missing, download it again'],
    downloadBusy: ['יש לסיים או לבטל את ההורדה קודם', 'Finish or cancel the download first'],
    speedBusy: ['בדיקת מהירות פועלת, נסו שוב בעוד רגע', 'A speed check is running, try again in a moment'],
    notInstalled: ['המודל אינו מותקן', "This model isn't installed"],
    language: ['המודל לא תומך בשפה שנבחרה', "This model doesn't cover the chosen language"],
    confirmRemove: ['לחצו שוב להסרה', 'Click again to remove'],
  };
  const ARM_MS = 5000; // an armed Remove waits this long for its second click

  let open = false;
  let openToken = 0;
  let state = null;
  let focusCode = null;
  let opener = null;
  let stateSeq = 0;
  let pollTimer = null;
  let renderQueued = false;
  let autoStarted = false; // the automatic speed checks of this open have begun
  let shownKey = null; // structureKey() of what the body shows now
  let progressEls = []; // [{ id, el }]: the progress lines on screen, updated in place
  let armed = null; // { button, timer }: a Remove waiting for its second click
  const errors = new Map(); // model id -> { code, detail, neededMB }
  const attempted = new Set(); // speed checks already tried since opening

  const tt = (en) => (typeof t === 'function' ? t(en) : en);
  function pair(he, en, cls) {
    const wrap = document.createElement('span');
    if (cls) wrap.className = cls;
    const h = document.createElement('span');
    h.className = 'lang-he';
    h.dir = 'rtl';
    h.textContent = he;
    const e = document.createElement('span');
    e.className = 'lang-en';
    e.dataset.enOrig = en; // lets setLang() re-translate it
    e.textContent = tt(en);
    wrap.append(h, e);
    return wrap;
  }
  // A label and its value (a link) in one Hebrew span, so the Hebrew UI reads right to left with
  // the label first. The Hebrew and English nodes are built separately: a node can only sit in one place.
  function pairNodes(heNodes, enNodes, cls) {
    const wrap = document.createElement('span');
    if (cls) wrap.className = cls;
    const h = document.createElement('span');
    h.className = 'lang-he';
    h.dir = 'rtl';
    h.append(...heNodes);
    const e = document.createElement('span');
    e.className = 'lang-en';
    e.append(...enNodes);
    wrap.append(h, e);
    return wrap;
  }
  const fixed = (key, cls) => pair(S[key][0], S[key][1], cls);
  function link(text, url) {
    const a = document.createElement('a');
    a.textContent = text;
    a.href = '#';
    a.addEventListener('click', (e) => { e.preventDefault(); api.openExternal(url); });
    return a;
  }
  function fact(...nodes) {
    const s = document.createElement('span');
    s.append(...nodes);
    return s;
  }
  const running = () => !!(state && state.running);
  const mb = (bytes) => LtModelRows.megabytes(bytes);

  function modelName(row) {
    const tier = TIER[row.tierWord] || ['', ''];
    return { he: (row.sourceName + ' ' + tier[0]).trim(), en: (row.sourceName + ' ' + tier[1]).trim() };
  }

  function errorNode(row, err) {
    const nm = modelName(row);
    if (err.code === 'disk') {
      return pair(`אין מספיק מקום פנוי: נדרשים ${err.neededMB} MB`, `Not enough disk space: ${err.neededMB} MB free needed`);
    }
    if (err.code === 'running') return fixed('running');
    if (err.code === 'model-missing') return fixed('missing');
    if (err.code === 'model-unknown') return fixed('notInstalled');
    if (err.code === 'language') return fixed('language');
    if (err.code === 'busy') return fixed(state && state.busy && state.busy.kind === 'speed' ? 'speedBusy' : 'downloadBusy');
    if (err.code === 'speed-failed') return pair(SPEED_TEXT.unknown[0], SPEED_TEXT.unknown[1]);
    const reason = err.detail || err.code;
    return pair(`ההורדה של ${nm.he} נכשלה: ${reason}`, `Download of ${nm.en} failed: ${reason}`);
  }

  // The progress line's text; it is only replaced when what it says changes.
  function fillProgress(el, doneBytes, totalBytes) {
    const verifying = totalBytes > 0 && doneBytes >= totalBytes;
    const pct = totalBytes > 0 ? Math.floor((doneBytes / totalBytes) * 100) : 0;
    const shown = verifying ? 'verify' : `${pct}|${mb(doneBytes)}|${mb(totalBytes)}`;
    if (el.dataset.shown === shown) return;
    el.dataset.shown = shown;
    el.textContent = '';
    if (verifying) el.appendChild(fixed('verifying'));
    else el.appendChild(pair(`מוריד… ${pct}% (${mb(doneBytes)} מתוך ${mb(totalBytes)} MB)`, `Downloading… ${pct}% (${mb(doneBytes)} of ${mb(totalBytes)} MB)`));
  }

  function rowEl(row, code) {
    const el = document.createElement('div');
    el.className = 'models-row';
    el.dataset.id = row.id;
    const tier = TIER[row.tierWord] || ['', ''];
    const head = document.createElement('div');
    head.className = 'models-row-head';
    const name = document.createElement('span');
    name.className = 'models-row-name';
    const src = () => (row.sourceUrl ? link(row.sourceName, row.sourceUrl) : document.createTextNode(row.sourceName));
    name.appendChild(pairNodes([document.createTextNode(tier[0] + ' · '), src()], [document.createTextNode(tt(tier[1]) + ' · '), src()]));
    head.appendChild(name);

    if (row.status === 'installed') head.appendChild(fixed('installed', 'models-status-ok'));
    else if (row.status === 'update') head.appendChild(fixed('update', 'models-status-update'));

    const actions = document.createElement('div');
    actions.className = 'models-actions';
    for (const a of row.actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'action-btn';
      b.dataset.action = a;
      b.disabled = running() || row.disabled.includes(a);
      b.appendChild(pair(BUTTON_TEXT[a][0], BUTTON_TEXT[a][1]));
      b.addEventListener('click', () => act(a, row, code, b));
      actions.appendChild(b);
    }
    head.appendChild(actions);
    el.appendChild(head);

    const facts = document.createElement('div');
    facts.className = 'models-facts';
    facts.appendChild(fact(row.downloadMB + ' MB'));
    facts.appendChild(fact(pair(`דורש ${row.memoryText} זיכרון`, `needs ${row.memoryText} memory`)));
    if (row.noPunctuation) facts.appendChild(fact(fixed('noPunct')));
    if (row.score) {
      const n = row.score.value;
      facts.appendChild(fact(row.score.unit === 'characters'
        ? pair(`${n} תווים שגויים מתוך 100 בבדיקה שלנו (דיבור מוקרא)`, `${n} wrong characters per 100 in our test (read speech)`)
        : pair(`${n} מילים שגויות מתוך 100 בבדיקה שלנו (דיבור מוקרא)`, `${n} wrong words per 100 in our test (read speech)`)));
    }
    if (row.realShow) facts.appendChild(fact(fixed('real')));
    if (row.licenceName) {
      const lic = () => (row.licenceUrl ? link(row.licenceName, row.licenceUrl) : document.createTextNode(row.licenceName));
      facts.appendChild(fact(pairNodes([document.createTextNode('רישיון: '), lic()], [document.createTextNode(tt('Licence: ')), lic()])));
    }
    if (row.alsoAdds.length) {
      const names = row.alsoAdds.map((c) => {
        const l = (state.languages || []).find((x) => x.code === c);
        return l ? l.english : c;
      }).join(', ');
      const n = row.alsoAdds.length;
      facts.appendChild(fact(pair(`מוסיף גם: ${names} (${n} שפות)`, `Also adds: ${names} (${n} languages)`)));
    }
    el.appendChild(facts);

    if (row.status === 'installed' || row.status === 'update' || row.status === 'withdrawn') {
      const line = document.createElement('div');
      line.className = 'models-facts';
      if (row.checking) line.appendChild(fixed('checking'));
      else {
        const s = SPEED_TEXT[row.speed] || SPEED_TEXT.unknown;
        line.appendChild(pair(s[0], s[1], 'models-speed-' + row.speed));
      }
      el.appendChild(line);
    }

    if (row.progress) {
      const p = document.createElement('div');
      p.className = 'models-progress';
      fillProgress(p, row.progress.doneBytes, row.progress.totalBytes);
      progressEls.push({ id: row.id, el: p });
      el.appendChild(p);
    }
    if (row.note) {
      const n = document.createElement('div');
      n.className = 'models-note';
      if (row.note.kind === 'withdrawn') n.appendChild(pair(`הוסר על ידי OnQue: ${row.note.text}`, `Withdrawn by OnQue: ${row.note.text}`));
      else if (row.note.kind === 'newer') n.appendChild(fixed('newer'));
      else n.appendChild(fixed('missing'));
      el.appendChild(n);
    }
    const err = errors.get(row.id);
    if (err && !row.progress) {
      const e = document.createElement('div');
      e.className = 'models-error';
      e.appendChild(errorNode(row, err));
      el.appendChild(e);
    }
    return el;
  }

  // Everything the body shows except the download's byte count, which updates in place. A button
  // rebuilt under the pointer loses the click (mouseup lands on a new element), so the body is
  // rebuilt only when this changes.
  function structureKey() {
    const b = state.busy;
    return JSON.stringify([
      focusCode, running(), (state.listStatus && state.listStatus.error) || null,
      state.languages, state.models, b ? [b.kind, b.id] : null, Array.from(errors.entries()),
    ]);
  }

  function updateProgress() {
    const b = state.busy;
    if (!b || b.kind !== 'download') return;
    for (const p of progressEls) if (p.id === b.id) fillProgress(p.el, b.doneBytes || 0, b.totalBytes || 0);
  }

  function render() {
    if (!open || !state) return;
    const key = structureKey();
    if (key === shownKey) { updateProgress(); return; }
    shownKey = key;
    disarm(); // the row is rebuilt, so an armed Remove goes back to Remove
    progressEls = [];
    const scroll = body.scrollTop;
    notice.textContent = '';
    const listError = state.listStatus && state.listStatus.error;
    if (running()) notice.appendChild(fixed('running'));
    else if (listError === 'newer-schema') notice.appendChild(fixed('newer'));
    else if (listError) notice.appendChild(fixed('listError'));
    body.textContent = '';
    for (const sec of LtModelRows.sections(state, focusCode)) {
      const s = document.createElement('div');
      s.className = 'models-section';
      s.dataset.code = sec.code;
      const title = document.createElement('div');
      title.className = 'models-section-title';
      title.textContent = sec.title;
      s.appendChild(title);
      if (sec.onlineOnly) {
        const o = document.createElement('div');
        o.className = 'models-online-only';
        o.appendChild(fixed('onlineOnly'));
        s.appendChild(o);
      }
      for (const row of sec.rows) s.appendChild(rowEl(row, sec.code));
      body.appendChild(s);
    }
    body.scrollTop = scroll;
  }
  function queueRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }

  async function reload(refresh) {
    const seq = ++stateSeq;
    const token = openToken;
    let st = null;
    try { st = await api.models.state(refresh ? { refresh: true } : {}); } catch (_) { st = null; }
    if (seq !== stateSeq || !open || token !== openToken || !st || !Array.isArray(st.models)) return null;
    state = st;
    render();
    // The first state of this open starts the automatic speed checks, whichever reload brings it:
    // on slow venue Wi-Fi the list refresh is overtaken by the 2 s poll.
    if (!autoStarted) { autoStarted = true; autoChecks(token); }
    return st;
  }

  // The language a model is checked in: the focus language when it covers it, else the first section that lists it.
  function checkLanguage(view) {
    const langs = Object.keys((view.facts && view.facts.languages) || {});
    if (focusCode && langs.includes(focusCode)) return focusCode;
    const sec = LtModelRows.sections(state, focusCode).find((s) => s.rows.some((r) => r.id === view.id));
    return sec ? sec.code : langs[0];
  }

  // One speed check at a time, only while idle; stops when the panel closes or captions start.
  async function autoChecks(token) {
    for (;;) {
      if (!open || token !== openToken || !state || running() || state.busy) return;
      const next = state.models.find((v) => (v.status === 'installed' || v.status === 'update')
        && v.speed.label === 'unknown' && !attempted.has(v.id));
      if (!next) return;
      attempted.add(next.id);
      const language = checkLanguage(next);
      state.busy = { kind: 'speed', id: next.id };
      render();
      try { await api.models.checkSpeed(next.id, language); } catch (_) { /* shown as unknown */ }
      if (!open || token !== openToken) return;
      await reload(false);
    }
  }

  // Remove takes two clicks on the same button: the first arms it, the second (within ARM_MS) removes.
  function arm(button) {
    disarm();
    button.textContent = '';
    button.appendChild(fixed('confirmRemove'));
    button.classList.add('models-armed');
    armed = { button, timer: setTimeout(disarm, ARM_MS) };
  }
  function disarm() {
    if (!armed) return;
    const { button, timer } = armed;
    armed = null;
    clearTimeout(timer);
    button.textContent = '';
    button.appendChild(pair(BUTTON_TEXT.remove[0], BUTTON_TEXT.remove[1]));
    button.classList.remove('models-armed');
  }

  async function act(action, row, code, button) {
    if (action === 'remove' && !(armed && armed.button === button)) { arm(button); return; }
    disarm(); // any other action reverts an armed Remove
    errors.delete(row.id);
    if (action === 'cancel') { try { await api.models.cancel(); } catch (_) { /* ignore */ } return; }
    let r;
    try {
      if (action === 'download' || action === 'update') {
        r = await api.models.download(row.id, code);
        if (r && r.ok) state.busy = { kind: 'download', id: row.id, doneBytes: 0, totalBytes: 0 };
      } else if (action === 'remove') {
        button.disabled = true; // until the row is rebuilt without the model
        r = await api.models.remove(row.id);
      } else if (action === 'check') {
        state.busy = { kind: 'speed', id: row.id };
        render();
        r = await api.models.checkSpeed(row.id, code);
      }
    } catch (e) { r = { ok: false, code: 'network', detail: String(e && e.message || e) }; }
    if (r && r.ok === false) errors.set(row.id, { code: r.code, detail: r.detail });
    await reload(false);
  }

  // The preload adds an ipcRenderer listener per call, so this runs once, here.
  api.models.onProgress((p) => {
    if (!open || !p || !state) return;
    if (p.phase === 'download') {
      // Same download: render() only moves its progress text. A new one rebuilds the rows.
      state.busy = { kind: 'download', id: p.id, doneBytes: p.doneBytes, totalBytes: p.totalBytes };
      queueRender();
      return;
    }
    if (p.phase === 'error') errors.set(p.id, { code: p.code, detail: p.detail, neededMB: p.neededMB });
    else if (p.phase === 'done' || p.phase === 'cancelled' || p.phase === 'removed') errors.delete(p.id);
    reload(false).then(() => { if (p.phase === 'done') autoChecks(openToken); });
  });

  function close() {
    if (!open) return;
    open = false;
    openToken++;
    clearInterval(pollTimer);
    pollTimer = null;
    disarm();
    shownKey = null;
    progressEls = [];
    modal.style.display = 'none';
    body.textContent = '';
    window.dispatchEvent(new CustomEvent('livetext:models-changed'));
    if (opener && opener.focus) opener.focus();
  }

  function openPanel(code) {
    if (open) return;
    open = true;
    openToken++;
    focusCode = typeof code === 'string' && code ? code : null;
    opener = document.activeElement;
    state = null;
    autoStarted = false;
    shownKey = null;
    progressEls = [];
    errors.clear();
    attempted.clear();
    notice.textContent = '';
    body.textContent = '';
    modal.style.display = 'flex';
    closeBtn.focus();
    // Notices captions starting or stopping; render() skips the rebuild when nothing changed.
    pollTimer = setInterval(() => { reload(false); }, 2000);
    reload(true); // its answer, or the poll's if that comes first, starts the speed checks
  }

  closeBtn.addEventListener('click', close);
  modal.addEventListener('mousedown', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', (e) => {
    if (open && e.key === 'Escape') { e.preventDefault(); close(); }
  });

  globalThis.LtModelsPanel = { open: openPanel };
})();
