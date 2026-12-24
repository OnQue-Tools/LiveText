'use strict';
// AI tab DOM: language picker, engine radios, Soniox key entry, input device, level meter, Start/Stop button, status line and the
// names (or corrections) box. Classic script loaded after ai-controller.js; drives LtAi.
(function () {
  const STORE_KEY = 'livetext_ai';
  const SEGMENTS = 10;
  const api = window.electronAPI.ai;
  let hasKey = false; // the online engine needs a stored key

  const appEl = document.getElementById('app');
  const languageEl = document.getElementById('ai-language');
  const offlineBox = document.getElementById('ai-offline-radios');
  const sonioxLabel = document.getElementById('ai-soniox-radio');
  const sonioxRadio = sonioxLabel.querySelector('input');
  const manageBtn = document.getElementById('ai-manage');
  const hintEl = document.getElementById('ai-choice-hint');
  const deviceEl = document.getElementById('ai-device');
  const levelEl = document.getElementById('ai-level');
  const startBtn = document.getElementById('ai-start');
  const statusEl = document.getElementById('ai-status');
  const prompterHintEl = document.getElementById('ai-prompter-hint');
  const namesEl = document.getElementById('ai-names');
  const keyEnterBtn = document.getElementById('ai-key-enter');
  const keyRemoveBtn = document.getElementById('ai-key-remove');
  const keyFormEl = document.getElementById('ai-key-form');
  const keyInputEl = document.getElementById('ai-key-input');
  const keyMsgEl = document.getElementById('ai-key-msg');
  let aiState = 'idle';
  let statusKey = '';

  // ── Saved choices: { deviceId, language, engine: { [code]: 'builtin'|'soniox' }, model: { [code]: modelId } } ──
  // Older saved shapes (a plain engine string) are ignored.
  const prefs = (() => {
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (_) { return {}; }
  })();
  let wantedDevice = typeof prefs.deviceId === 'string' && prefs.deviceId ? prefs.deviceId : 'default';
  let langCode = typeof prefs.language === 'string' && /^[a-z]{2,3}$/.test(prefs.language) ? prefs.language : 'he';
  const savedEngine = prefs.engine && typeof prefs.engine === 'object' ? Object.assign({}, prefs.engine) : {};
  const savedModel = prefs.model && typeof prefs.model === 'object' ? Object.assign({}, prefs.model) : {};

  // The list's state; the built-in catalogue stands in until the first answer.
  let modelsState = { languages: LtLanguages.LANGUAGES, models: [] };
  let row = null; // the engine row's model for the current language

  const offlineRadios = () => Array.from(offlineBox.querySelectorAll('input'));
  function getEngine() { return sonioxRadio.checked ? 'soniox' : 'builtin'; }
  function checkedModel() {
    const r = offlineRadios().find((x) => x.checked);
    return r ? r.value : row.modelId;
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        deviceId: wantedDevice, language: langCode, engine: savedEngine, model: savedModel,
      }));
    } catch (_) {}
  }

  function currentRow() {
    return LtAiChoice.engineRowModel(modelsState, langCode, { engine: savedEngine, model: savedModel }, hasKey);
  }

  // The operator's engine or model pick for the current language.
  function onEnginePicked() {
    savedEngine[langCode] = getEngine();
    const m = checkedModel();
    if (m) savedModel[langCode] = m;
    savePrefs();
    renderHint();
  }

  const TIER = { light: ['קל', 'Light'], accurate: ['מדויק', 'Accurate'] };
  const SPEED_TEXT = {
    fits: ['מתאים למחשב זה', 'fits this computer'],
    tight: ['על הגבול במחשב זה', 'tight on this computer'],
    slow: ['איטי מדי לשידור חי במחשב זה', 'too slow for a live show on this computer'],
    unknown: ['המהירות טרם נבדקה', 'speed not checked yet'],
  };
  const TAG_TEXT = {
    ready: ['מוכן לא מקוון', 'offline ready'],
    download: ['זמין להורדה', 'download available'],
    online: ['מקוון בלבד', 'online only'],
  };
  const HINT_TEXT = {
    'first-run': ['הורידו שפה כדי לתמלל בלי אינטרנט', 'Download a language to use captions offline', ''],
    'need-one': ['הורידו שפה או הזינו מפתח Soniox', 'Download a language or enter a Soniox key', ''],
    'no-backup': ['אין גיבוי לא מקוון לשפה זו. אם האינטרנט ייפול, הכתוביות ייעצרו.', 'No offline backup for this language. If the internet drops, captions stop.', 'ai-hint-warn'],
    'too-slow': ['המודל הזה איטי מדי לשידור חי במחשב זה', 'This model is too slow for a live show on this computer', 'ai-hint-warn'],
  };

  const label = (pair) => (_activeLang === 'he' ? pair[0] : t(pair[1]));

  function renderLanguages() {
    const langs = modelsState.languages && modelsState.languages.length ? modelsState.languages : LtLanguages.LANGUAGES;
    languageEl.textContent = '';
    languageEl.dir = _activeLang === 'he' ? 'rtl' : 'ltr'; // option text can't hold a span, so the select carries the direction
    langs.forEach((l) => {
      const o = document.createElement('option');
      o.value = l.code;
      o.textContent = LtLanguages.displayName(l) + ' · ' + label(TAG_TEXT[LtAiChoice.languageTag(modelsState, l.code)]);
      languageEl.appendChild(o);
    });
    if (!langs.some((l) => l.code === langCode)) {
      const o = document.createElement('option'); // a saved language the catalogue no longer lists
      o.value = langCode;
      o.textContent = langCode;
      languageEl.appendChild(o);
    }
    languageEl.value = langCode;
  }

  function pairSpan(he, en, cls) {
    const wrap = document.createElement('span');
    if (cls) wrap.className = cls;
    const h = document.createElement('span');
    h.className = 'lang-he';
    h.dir = 'rtl';
    h.textContent = he;
    const e = document.createElement('span');
    e.className = 'lang-en';
    e.dataset.enOrig = en; // lets setLang() re-translate it
    e.textContent = t(en);
    wrap.append(h, e);
    return wrap;
  }

  // One line per hint (a warning and the download pointer can show together).
  function renderHint() {
    row = currentRow();
    hintEl.textContent = '';
    for (const key of row.hints) {
      const h = HINT_TEXT[key];
      if (!h) continue;
      const line = document.createElement('div');
      line.className = h[2] ? 'ai-hint-line ' + h[2] : 'ai-hint-line';
      line.appendChild(pairSpan(h[0], h[1]));
      hintEl.appendChild(line);
    }
    refreshControls();
  }

  // Rebuilds the engine row for the current language.
  function renderEngines() {
    row = currentRow();
    offlineBox.textContent = '';
    row.radios.forEach((r) => {
      const lab = document.createElement('label');
      lab.className = 'ai-radio';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = 'ai-engine';
      input.value = r.value;
      input.checked = row.engine === 'builtin' && r.value === row.modelId;
      input.addEventListener('change', onEnginePicked);
      const tier = TIER[r.tier] || ['', ''];
      const src = r.source ? ' · ' + r.source : ''; // two radios of one tier: "Offline · Light · ivrit.ai"
      const body = document.createElement('span');
      body.className = 'ai-radio-body';
      body.appendChild(pairSpan('לא מקוון · ' + tier[0] + src, 'Offline · ' + tier[1] + src));
      const sub = document.createElement('span');
      sub.className = 'ai-radio-sub';
      const sp = SPEED_TEXT[r.speed] || SPEED_TEXT.unknown;
      sub.appendChild(pairSpan(sp[0], sp[1], 'ai-speed-' + r.speed));
      if (r.noPunctuation) sub.appendChild(pairSpan('ללא פיסוק', 'no punctuation'));
      body.appendChild(sub);
      lab.append(input, body);
      offlineBox.appendChild(lab);
    });
    sonioxLabel.hidden = !row.soniox;
    sonioxRadio.checked = row.engine === 'soniox';
    renderHint();
  }

  sonioxRadio.addEventListener('change', onEnginePicked);

  // ── State of the models list ──
  let stateSeq = 0;
  async function refreshState(refresh) {
    const seq = ++stateSeq;
    let st = null;
    try { st = await window.electronAPI.models.state({ refresh: !!refresh }); } catch (_) { st = null; }
    if (seq !== stateSeq || !st || !Array.isArray(st.models)) return;
    modelsState = st;
    renderLanguages();
    renderEngines();
  }

  // One listener for the whole page (the preload adds a listener on every call).
  window.electronAPI.models.onProgress((p) => {
    if (p && (p.phase === 'done' || p.phase === 'removed' || p.phase === 'speed')) refreshState(false);
  });

  // The offline languages panel changed what is installed.
  window.addEventListener('livetext:models-changed', () => refreshState(false));
  // The operator switched the UI language: tags and direction follow.
  window.addEventListener('livetext:ui-lang', () => renderLanguages());

  languageEl.addEventListener('change', () => {
    langCode = languageEl.value;
    applyDirection(LtLanguages.rulesFor(langCode, modelsState.languages).dir); // only an operator's change
    renderEngines();
    savePrefs();
  });
  manageBtn.addEventListener('click', () => { if (globalThis.LtModelsPanel) globalThis.LtModelsPanel.open(langCode); });

  // ── Input devices ──
  async function refreshDevices() {
    const before = deviceEl.value;
    let list = [];
    try { list = await LtCapture.listInputs(); } catch (_) { /* no media devices */ }
    if (!list.length) list = [{ deviceId: 'default', label: '' }];
    deviceEl.innerHTML = '';
    list.forEach((d, i) => {
      const o = document.createElement('option');
      o.value = d.deviceId;
      o.textContent = d.label || (d.deviceId === 'default' ? 'ברירת מחדל / Default' : `כניסה ${i + 1} / Input ${i + 1}`);
      deviceEl.appendChild(o);
    });
    deviceEl.value = list.some((d) => d.deviceId === wantedDevice) ? wantedDevice : list[0].deviceId;
    if (before && deviceEl.value !== before) syncPreview(); // the selected device went away
    return list;
  }

  // Device labels become readable once capture has been allowed.
  let labelsKnown = false;
  function refreshLabels() {
    return refreshDevices().then((list) => { labelsKnown = list.some((d) => d.label); });
  }

  // Meter-only input preview while the AI tab is visible; the controller hands it to Start.
  const aiTab = document.querySelector('.tab-content[data-tab="ai"]');
  const tabVisible = () => aiTab.classList.contains('active');
  function syncPreview() {
    LtAi.setPreview(tabVisible()).then(() => { if (!labelsKnown && tabVisible()) refreshLabels(); });
  }

  deviceEl.addEventListener('change', () => { wantedDevice = deviceEl.value; savePrefs(); syncPreview(); });
  if (navigator.mediaDevices) navigator.mediaDevices.addEventListener('devicechange', refreshDevices);
  refreshLabels();

  // ── Level meter ──
  const segs = [];
  for (let i = 0; i < SEGMENTS; i++) {
    const s = document.createElement('span');
    s.className = 'ai-seg';
    levelEl.appendChild(s);
    segs.push(s);
  }
  function setLevel(peak) {
    // Square root so ordinary speech (peaks around 0.05 to 0.3) lights a good part of the bar.
    const lit = Math.min(SEGMENTS, Math.round(Math.sqrt(Math.max(0, peak || 0)) * SEGMENTS));
    segs.forEach((s, i) => s.classList.toggle('on', i < lit));
  }

  // ── Status line ──
  function setStatus(m) {
    const key = m ? m.tone + '|' + m.he + '|' + m.en : '';
    if (key === statusKey) return;
    statusKey = key;
    statusEl.className = 'ai-status' + (m ? ' ai-status-' + m.tone : '');
    statusEl.textContent = '';
    if (!m) return;
    const he = document.createElement('span');
    he.className = 'lang-he';
    he.dir = 'rtl'; // keeps "מאזין, Soniox" and English error details in reading order
    he.textContent = m.he;
    const en = document.createElement('span');
    en.className = 'lang-en';
    en.dataset.enOrig = m.en; // lets setLang() re-translate it
    en.textContent = t(m.en);
    statusEl.append(he, en);
  }

  // ── Controls ──
  function refreshControls() {
    const idle = aiState === 'idle';
    startBtn.classList.toggle('running', !idle);
    startBtn.disabled = aiState === 'starting' || aiState === 'stopping'
      || (idle && !(row && row.startEnabled));
    if (prompterHintEl) prompterHintEl.hidden = settings.outputMode !== 'prompter'; // Start means voice follow there
    namesEl.disabled = !idle; // edits apply at the next Start
    deviceEl.disabled = !idle;
    languageEl.disabled = !idle;
    manageBtn.disabled = !idle;
    offlineRadios().forEach((r) => { r.disabled = !idle; });
    sonioxRadio.disabled = !idle || !hasKey;
    keyEnterBtn.disabled = !idle;
    keyRemoveBtn.disabled = !idle;
    keyRemoveBtn.hidden = !hasKey;
  }

  // ── Soniox key: entered here, held and encrypted by the main process; never read back ──
  function bilingual(he, en, cls) {
    const row = document.createElement('div');
    row.className = cls;
    const h = document.createElement('span');
    h.className = 'lang-he';
    h.dir = 'rtl';
    h.textContent = he;
    const e = document.createElement('span');
    e.className = 'lang-en';
    e.dataset.enOrig = en; // lets setLang() re-translate it
    e.textContent = t(en);
    row.append(h, e);
    return row;
  }

  // lines: [[he, en, 'ok' | 'warn' | 'error'], ...]
  function showKeyMsg(lines) {
    keyMsgEl.textContent = '';
    (lines || []).forEach(([he, en, tone]) => keyMsgEl.appendChild(bilingual(he, en, 'ai-key-' + tone)));
  }

  async function refreshKey() {
    try {
      const st = await api.keyStatus();
      hasKey = !!(st && st.hasKey);
    } catch (_) { hasKey = false; }
    renderEngines(); // the Soniox radio, the saved choice and the hints depend on the key
  }

  function openKeyForm(on) {
    keyFormEl.hidden = !on;
    keyInputEl.value = '';
    if (on) { showKeyMsg([]); keyInputEl.focus(); }
  }

  keyEnterBtn.addEventListener('click', () => openKeyForm(keyFormEl.hidden));
  document.getElementById('ai-key-cancel').addEventListener('click', () => openKeyForm(false));
  keyFormEl.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const value = keyInputEl.value.trim();
    if (!value) return;
    keyInputEl.value = '';
    openKeyForm(false);
    let res = null;
    try { res = await api.setKey(value); } catch (_) { res = null; }
    if (!res || !res.ok) {
      showKeyMsg([['לא ניתן היה לשמור את המפתח', 'Could not save the key', 'error']]);
    } else {
      const lines = [res.persisted
        ? ['המפתח נשמר ✓', 'key saved ✓', 'ok']
        : ['המפתח יישמר רק עד סגירת LiveText', 'key kept until LiveText closes', 'warn']];
      if (res.staleFileRemoved === false) lines.push(['לא ניתן היה למחוק מפתח ישן', 'Could not delete an old key file', 'warn']);
      showKeyMsg(lines);
    }
    await refreshKey();
  });
  keyRemoveBtn.addEventListener('click', async () => {
    let res = null;
    try { res = await api.clearKey(); } catch (_) { res = null; }
    showKeyMsg(res && res.ok ? [] : [['לא ניתן היה למחוק את המפתח', 'Could not remove the key', 'error']]);
    await refreshKey();
  });
  document.querySelectorAll('.ai-link[data-url]').forEach((a) => a.addEventListener('click', (ev) => {
    ev.preventDefault();
    window.electronAPI.openExternal(a.dataset.url);
  }));

  function setState(s) {
    aiState = s;
    refreshControls();
    if (s === 'running' && !labelsKnown) refreshLabels();
  }

  // The output mode lives in control.js; follow it through #app's mode-prompter class.
  new MutationObserver(refreshControls).observe(appEl, { attributes: true, attributeFilter: ['class'] });
  // Tab switching lives in control.js too; follow the AI tab's "active" class.
  new MutationObserver(() => {
    syncPreview();
    if (tabVisible() && aiState === 'idle') { renderLanguages(); refreshState(true); }
  }).observe(aiTab, { attributes: true, attributeFilter: ['class'] });

  document.querySelectorAll('[data-names-mode]').forEach((el) => {
    el.hidden = el.dataset.namesMode !== LtAiConfig.NAMES_MODE;
  });
  if (LtAiConfig.NAMES_MODE === 'replace') namesEl.placeholder = 'גיא זו ארץ ← גיא זוארץ';

  // What Start runs: the engine, the language and the offline model (the fallback pick for Soniox).
  function getChoice() {
    const engine = getEngine();
    const modelId = checkedModel() || null;
    const mv = (modelsState.models || []).find((v) => v.id === modelId);
    const lang = (modelsState.languages || []).find((l) => l.code === langCode);
    let name = 'Soniox';
    if (engine === 'builtin') {
      const tier = mv && TIER[mv.facts.tier] ? TIER[mv.facts.tier][1] : '';
      name = [mv && mv.facts.source ? mv.facts.source.name : '', tier].filter(Boolean).join(' ');
    }
    return {
      engine,
      language: langCode,
      modelId,
      rules: LtLanguages.rulesFor(langCode, modelsState.languages),
      label: (lang ? lang.english : langCode) + ' · ' + name,
    };
  }

  startBtn.addEventListener('click', () => { LtAi.toggle(); });
  renderLanguages();
  renderEngines();
  refreshKey();
  refreshState(false);

  LtAi.attachView({
    getEngine,
    getChoice,
    getDeviceId: () => deviceEl.value || 'default',
    getNamesText: () => namesEl.value,
    setNamesText: (text) => { namesEl.value = text; },
    setState,
    setStatus,
    setLevel,
  });
  syncPreview();
})();
