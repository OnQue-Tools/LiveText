'use strict';
// Main-process models service: fetches and caches the online model list, merges it with what is
// installed, runs downloads and removals over IPC. CommonJS, main process only.
const path = require('path');
const { parseModelList, currentEntries, LIST_SCHEMA } = require('./model-list');
const { LANGUAGES, mergeLanguages } = require('./languages');
const { KNOWN_KINDS } = require('./engines/builtin');
const { toOfflineModel } = require('./model-store');
const { fetchAllowed, downloadModel, DownloadError } = require('./model-download');
const { speedLabel } = require('./model-choice');

const LIST_URL = 'https://onque.io/downloads/livetext-models.json';
const REFETCH_MS = 10 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15000;
const MAX_LIST_BYTES = 1024 * 1024;
const SPEED_TIMEOUT_MS = 120 * 1000;
const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const LANG_RE = /^[a-z]{2,3}$/;

const validId = (id) => typeof id === 'string' && ID_RE.test(id) && !id.includes('..');
const validLang = (l) => typeof l === 'string' && LANG_RE.test(l);
const refuse = (code) => ({ ok: false, code });

class TooBig extends Error {}

// Reads a response body as text, stopping at MAX_LIST_BYTES.
async function readLimited(res) {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_LIST_BYTES) throw new TooBig();
  if (!res.body || !res.body.getReader) {
    const text = await res.text();
    if (Buffer.byteLength(text) > MAX_LIST_BYTES) throw new TooBig();
    return text;
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MAX_LIST_BYTES) { try { await reader.cancel(); } catch (_) { /* ignore */ } throw new TooBig(); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function setupModels({
  ipcMain, fetch, fs, store, paths, appVersion, getControlWin, isCaptionsRunning,
  now = Date.now, listUrl = LIST_URL, utilityProcess, setTimeout: setTimer = setTimeout, clearTimeout: clearTimer = clearTimeout,
}) {
  const userAgent = `LiveText/${appVersion}`;
  const parseOpts = { knownKinds: KNOWN_KINDS, maxSchema: LIST_SCHEMA };

  let list = null; // parsed list (parseModelList result) or null
  let listStatus = { source: 'none', error: null, fetchedAt: null };
  let cacheLoaded = false;
  let lastAttempt = -Infinity;
  let fetching = null;
  let dl = null; // { id, controller, doneBytes, totalBytes }
  let sp = null; // { id } while a speed check runs

  const running = () => !!(isCaptionsRunning && isCaptionsRunning());

  function send(payload) {
    try {
      const win = getControlWin();
      if (win && !win.isDestroyed()) win.webContents.send('models-progress', payload);
    } catch (_) { /* window gone */ }
  }

  // A list is only worth keeping when it parses and really has a models array.
  function usable(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.models)) return null;
    const parsed = parseModelList(raw, parseOpts);
    return parsed.ok ? parsed : null;
  }

  function loadCache() {
    if (cacheLoaded) return;
    cacheLoaded = true;
    try {
      const j = JSON.parse(fs.readFileSync(paths.listCache, 'utf8'));
      const parsed = usable(j && j.raw);
      if (parsed) {
        list = parsed;
        listStatus = { source: 'cache', error: null, fetchedAt: typeof j.fetchedAt === 'number' ? j.fetchedAt : null };
      }
    } catch (_) { /* no cache yet */ }
  }

  function writeCache(raw, fetchedAt) {
    try {
      fs.mkdirSync(path.dirname(paths.listCache), { recursive: true });
      const tmp = paths.listCache + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ fetchedAt, raw }));
      fs.renameSync(tmp, paths.listCache);
    } catch (e) {
      console.error('[models] could not write the list cache:', e && e.message);
    }
  }

  function fail(error) {
    // Keep whatever list we already have; only the status changes.
    listStatus = { source: list ? 'cache' : 'none', error, fetchedAt: listStatus.fetchedAt };
  }

  async function fetchList() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      let text;
      try {
        const res = await fetchAllowed(listUrl, {
          fetch, headers: { 'User-Agent': userAgent }, signal: controller.signal,
        });
        if (res.status !== 200) {
          try { if (res.body && res.body.cancel) await res.body.cancel(); } catch (_) { /* ignore */ }
          return fail('unreachable');
        }
        text = await readLimited(res);
      } catch (e) {
        return fail(e instanceof TooBig ? 'malformed' : 'unreachable');
      }
      let raw;
      try { raw = JSON.parse(text); } catch (_) { return fail('malformed'); }
      const parsed = raw && typeof raw === 'object' ? parseModelList(raw, parseOpts) : null;
      if (parsed && !parsed.ok && parsed.error === 'newer schema') return fail('newer-schema');
      if (!parsed || !parsed.ok || !Array.isArray(raw.models)) return fail('malformed');
      const fetchedAt = now();
      list = parsed;
      listStatus = { source: 'online', error: null, fetchedAt };
      writeCache(raw, fetchedAt);
    } finally {
      clearTimeout(timer);
    }
  }

  function loadDevList() {
    try {
      const raw = JSON.parse(fs.readFileSync(paths.devListFile, 'utf8'));
      const parsed = usable(raw);
      if (!parsed) throw new Error('malformed');
      list = parsed;
      listStatus = { source: 'dev', error: null, fetchedAt: null };
    } catch (_) {
      list = null;
      listStatus = { source: 'none', error: 'malformed', fetchedAt: null };
    }
  }

  async function refreshList() {
    if (paths.devListFile) { loadDevList(); return; }
    if (running()) return;
    if (now() - lastAttempt < REFETCH_MS) return;
    lastAttempt = now();
    if (!fetching) fetching = fetchList().finally(() => { fetching = null; });
    await fetching;
  }

  function busy() {
    return dl ? 'download' : sp ? 'speed' : null;
  }

  function buildViews() {
    const entries = list ? list.models : [];
    const current = currentEntries(entries);
    const installedList = store.installed();
    const speed = store.readSpeed();
    const byId = new Map(installedList.map((m) => [m.id, m]));
    const ids = new Set([...byId.keys(), ...current.keys()]);
    const views = [];
    for (const id of ids) {
      const inst = byId.get(id) || null;
      const entry = current.get(id) || null;
      let status;
      let withdrawnNote = '';
      if (inst) {
        const wd = entries.find((m) => m.id === id && m.version === inst.version && m.withdrawn);
        if (!store.check(id).ok) status = 'broken';
        else if (wd) { status = 'withdrawn'; withdrawnNote = wd.withdrawnNote || ''; }
        else if (entry && entry.version !== inst.version) status = 'update';
        else status = 'installed';
      } else {
        status = entry && entry.supported ? 'available' : 'unsupported';
      }
      const src = entry || inst;
      const facts = {
        tier: src.tier, languages: src.languages, source: src.source, licence: src.licence,
        downloadMB: src.downloadMB, memoryMB: src.memoryMB, score: src.score,
        realShowTested: src.realShowTested, punctuation: src.punctuation,
      };
      const r = inst ? speed[`${id}@${inst.version}`] : null;
      const fresh = r && r.appVersion === appVersion;
      views.push({
        id, entry, installed: inst, status, withdrawnNote, facts,
        speed: {
          label: fresh ? speedLabel(r.ratio) : 'unknown',
          ratio: fresh ? r.ratio : null,
          language: fresh ? r.language : null,
        },
      });
    }
    return views.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async function getState(opts) {
    if (!cacheLoaded && !(paths && paths.devListFile)) loadCache();
    if (opts && opts.refresh === true) {
      try { await refreshList(); } catch (e) { console.error('[models] list refresh failed:', e && e.message); }
    } else if (paths.devListFile && !list) {
      loadDevList();
    }
    return {
      running: running(),
      listStatus: { ...listStatus },
      languages: mergeLanguages(LANGUAGES, list ? list.languages : []),
      models: buildViews(),
      busy: dl ? { kind: 'download', id: dl.id, doneBytes: dl.doneBytes, totalBytes: dl.totalBytes }
        : sp ? { kind: 'speed', id: sp.id } : null,
    };
  }

  function startDownload(id, language, entry) {
    const controller = new AbortController();
    dl = { id, controller, doneBytes: 0, totalBytes: 0 };
    const onProgress = (p) => {
      if (dl && dl.id === id && p.phase === 'download') { dl.doneBytes = p.doneBytes; dl.totalBytes = p.totalBytes; }
      send(p);
    };
    downloadModel(entry, { store, fetch, userAgent, signal: controller.signal, onProgress })
      .then(() => {
        dl = null;
        // Mark the check as running before 'done' goes out, so state() on 'done' already shows it.
        const r = resolve(id, language);
        if (r.ok) startSpeedCheck(id, r.model);
        send({ id, phase: 'done' });
      })
      .catch((e) => {
        dl = null;
        if (e instanceof DownloadError && e.code === 'cancelled') { send({ id, phase: 'cancelled' }); return; }
        const payload = { id, phase: 'error', code: e instanceof DownloadError ? e.code : 'network', detail: e instanceof DownloadError ? e.detail : String(e && e.message || e) };
        if (e instanceof DownloadError && e.neededMB !== undefined) payload.neededMB = e.neededMB;
        send(payload);
      });
  }

  // Runs the speed check in its own utility process. Sets the busy state at once; always kills
  // the child and clears the state. Resolves { ok: true, ratio } or { ok: false, code: 'speed-failed' }.
  function startSpeedCheck(id, model) {
    sp = { id };
    return new Promise((done) => {
      let child = null;
      let timer = null;
      let settled = false;
      const finish = (ratio) => {
        if (settled) return;
        settled = true;
        clearTimer(timer);
        try { if (child) child.kill(); } catch (_) { /* already gone */ }
        let ok = typeof ratio === 'number' && Number.isFinite(ratio);
        if (ok) {
          try {
            store.writeSpeed(id, model.version, { ratio, language: model.language, appVersion, checkedAt: now() });
          } catch (e) {
            console.error('[models] could not store the speed result:', e && e.message);
            ok = false;
          }
        }
        sp = null;
        if (ok) { send({ id, phase: 'speed', ratio }); done({ ok: true, ratio }); }
        else { send({ id, phase: 'speed', ratio: null, code: 'speed-failed' }); done(refuse('speed-failed')); }
      };
      try {
        child = utilityProcess.fork(paths.engineHost, [], { serviceName: 'LiveText speed check' });
        child.on('message', (m) => {
          if (m && m.type === 'speed-result') finish(m.ratio);
          else if (m && m.type === 'speed-error') finish(null);
        });
        child.on('exit', () => finish(null));
        timer = setTimer(() => finish(null), SPEED_TIMEOUT_MS);
        child.postMessage({ type: 'speed', model, clip: paths.speedClip });
      } catch (e) {
        console.error('[models] speed check could not start:', e && e.message);
        finish(null);
      }
    });
  }

  function resolve(id, language) {
    if (!validId(id)) return refuse('model-unknown');
    if (!store.get(id)) return refuse('model-unknown');
    const c = store.check(id);
    if (!c.ok) return refuse('model-missing');
    if (!validLang(language) || !c.model.languages || !Object.prototype.hasOwnProperty.call(c.model.languages, language)) return refuse('language');
    return { ok: true, model: toOfflineModel(c.model, language) };
  }

  ipcMain.handle('models-state', (_e, opts) => getState(opts && typeof opts === 'object' ? opts : {}));

  ipcMain.handle('models-download', (_e, p) => {
    if (!p || typeof p !== 'object' || !validId(p.id) || !validLang(p.language)) return refuse('invalid');
    if (running()) return refuse('running');
    if (busy()) return refuse('busy');
    if (paths.devListFile) { if (!list) loadDevList(); } else loadCache();
    const entry = list ? currentEntries(list.models).get(p.id) : null;
    if (!entry || !entry.supported || !entry.files.length) return refuse('unavailable');
    if (!entry.languages || !Object.prototype.hasOwnProperty.call(entry.languages, p.language)) return refuse('language');
    startDownload(p.id, p.language, entry);
    return { ok: true };
  });

  ipcMain.handle('models-speed', (_e, p) => {
    if (!p || typeof p !== 'object' || !validId(p.id) || !validLang(p.language)) return refuse('invalid');
    if (running()) return refuse('running');
    if (busy()) return refuse('busy');
    const r = resolve(p.id, p.language);
    if (!r.ok) return r;
    return startSpeedCheck(p.id, r.model);
  });

  ipcMain.handle('models-cancel', () => {
    if (dl) dl.controller.abort();
    return { ok: true };
  });

  ipcMain.handle('models-remove', (_e, p) => {
    if (!p || typeof p !== 'object' || !validId(p.id)) return refuse('invalid');
    if (running()) return refuse('running');
    if (dl && dl.id === p.id) return refuse('busy');
    if (sp && sp.id === p.id) return refuse('busy');
    try {
      store.remove(p.id);
    } catch (e) {
      console.error('[models] remove failed:', e && e.message);
      return refuse('failed');
    }
    send({ id: p.id, phase: 'removed' });
    return { ok: true };
  });

  return { busy, resolve };
}

module.exports = { setupModels, LIST_URL };
