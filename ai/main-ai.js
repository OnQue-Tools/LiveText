'use strict';
// Main-process side of AI captions: engine utility process lifecycle, API key IPC,
// renderer MessagePort hand-off and the session permission policy.
const fs = require('fs');
const { createKeyStore } = require('./key-store');
const { createRestartPolicy } = require('./restart-policy');

const STOP_KILL_MS = 2000;

function setupAi({ ipcMain, utilityProcess, MessageChannelMain, safeStorage, session, getControlWin, paths, models = null }) {
  const keys = createKeyStore({ safeStorage, filePath: paths.keyFile, fs });
  const policy = createRestartPolicy({ maxCrashes: 3, windowMs: 60000 });
  let child = null;
  let wanted = false;       // true between ai-start and ai-stop
  let lastOpts = null;      // { engine, language, offline, names } of the last ai-start
  let killTimer = null;

  function controlWin() {
    const w = getControlWin();
    return w && !w.isDestroyed() ? w : null;
  }

  function sendStatus(payload) {
    const w = controlWin();
    if (w) w.webContents.send('ai-main-status', payload);
  }

  function buildConfig() {
    const cfg = {
      engine: lastOpts.engine,
      language: lastOpts.language,
      offline: lastOpts.offline,
      workDir: paths.workDir,
      names: lastOpts.names,
    };
    if (cfg.engine === 'soniox') cfg.apiKey = keys.get();
    return cfg;
  }

  function spawn() {
    const proc = utilityProcess.fork(paths.engineHost, [], { serviceName: 'LiveText AI engine' });
    child = proc;
    proc.on('exit', () => onExit(proc));
    // The host reports a fallback, so a crash restart doesn't switch back to Soniox (spec 5.2).
    proc.on('message', (m) => {
      if (proc === child && lastOpts && m && m.type === 'engine' && m.engine === 'builtin') {
        lastOpts = { ...lastOpts, engine: 'builtin' };
      }
    });
    attachPort(proc);
    proc.postMessage({ type: 'start', config: buildConfig() });
  }

  // A fresh channel for every start/restart: one end to the child, one to the control window.
  function attachPort(proc) {
    const channel = new MessageChannelMain();
    proc.postMessage({ type: 'init' }, [channel.port2]);
    const w = controlWin();
    if (w) w.webContents.postMessage('ai-port', null, [channel.port1]);
  }

  // Any exit while captions are wanted is a crash, a clean one (code 0) included.
  function onExit(proc) {
    if (proc !== child) return;
    child = null;
    if (killTimer) { clearTimeout(killTimer); killTimer = null; }
    if (!wanted) return;
    if (policy.onCrash(Date.now()) === 'restart') {
      sendStatus({ state: 'restarting' });
      try { spawn(); } catch (_) { wanted = false; sendStatus({ state: 'error', detail: 'Engine failed to restart' }); }
    } else {
      wanted = false;
      sendStatus({ state: 'error', detail: 'Engine crashed repeatedly' });
    }
  }

  const REFUSALS = {
    'download-busy': 'Finish or cancel the download first',
    'speed-busy': 'A speed check is running, try again in a moment',
    'no-key': 'No Soniox key set',
    'no-model': "This model isn't installed",
    'model-unknown': "This model isn't installed",
    'model-missing': 'Model files missing, download it again',
    language: "This model doesn't cover the chosen language",
  };
  const refuse = (code) => ({ ok: false, code, error: REFUSALS[code] || code });

  // Shared by ai-precheck and ai-start. Returns { refusal } or { engine, language, offline }.
  function check(opts) {
    const o = opts || {};
    const engine = o.engine === 'soniox' ? 'soniox' : 'builtin';
    const language = typeof o.language === 'string' && /^[a-z]{2,3}$/.test(o.language) ? o.language : 'he';
    const modelId = typeof o.modelId === 'string' && o.modelId ? o.modelId : null;
    const busy = models ? models.busy() : null;
    if (busy === 'download') return { refusal: 'download-busy' };
    if (busy === 'speed') return { refusal: 'speed-busy' };
    if (engine === 'soniox' && !keys.get()) return { refusal: 'no-key' };
    let r = null;
    if (models && modelId) r = models.resolve(modelId, language);
    if (engine === 'builtin') {
      if (!modelId || !models) return { refusal: 'no-model' };
      if (!r.ok) return { refusal: r.code };
    }
    return { engine, language, offline: r && r.ok ? r.model : null };
  }

  ipcMain.handle('ai-precheck', (_e, opts) => {
    const c = check(opts);
    return c.refusal ? refuse(c.refusal) : { ok: true };
  });

  ipcMain.handle('ai-start', (_e, opts) => {
    const c = check(opts);
    if (c.refusal) return refuse(c.refusal);
    const { engine, language, offline } = c;
    const names = opts && Array.isArray(opts.names) ? opts.names.filter((n) => typeof n === 'string') : [];
    if (!controlWin()) return { ok: false, error: 'No control window' };
    if (killTimer) { clearTimeout(killTimer); killTimer = null; }
    lastOpts = { engine, language, offline, names };
    wanted = true;
    policy.reset();
    try {
      if (child) {
        attachPort(child);
        child.postMessage({ type: 'start', config: buildConfig() });
      } else {
        spawn();
      }
    } catch (_) {
      wanted = false;
      return { ok: false, error: 'Engine failed to start' };
    }
    return { ok: true };
  });

  ipcMain.handle('ai-stop', () => {
    wanted = false;
    const proc = child;
    if (!proc) return;
    try { proc.postMessage({ type: 'stop' }); } catch (_) { /* already gone */ }
    if (killTimer) clearTimeout(killTimer);
    killTimer = setTimeout(() => {
      killTimer = null;
      if (child === proc) { try { proc.kill(); } catch (_) { /* gone */ } }
    }, STOP_KILL_MS);
  });

  ipcMain.handle('ai-key-set', (_e, key) => {
    if (typeof key !== 'string' || !key.trim()) return { ok: false };
    const { persisted, staleFileRemoved } = keys.set(key.trim());
    return { ok: true, persisted, staleFileRemoved };
  });
  ipcMain.handle('ai-key-clear', () => keys.clear()); // { ok: false } if the file could not be removed
  ipcMain.handle('ai-key-status', () => keys.status());

  // Permission policy: only the control window, only what it uses.
  //  - media (audio only): microphone capture for captions
  //  - midi / midiSysex: Web MIDI control (control.js requestMIDIAccess)
  //  - clipboard-read / clipboard-sanitized-write: navigator.clipboard in control.js
  const ALLOWED = new Set(['midi', 'midiSysex', 'clipboard-read', 'clipboard-sanitized-write']);
  function isControl(wc) {
    const w = controlWin();
    return !!(w && wc && wc === w.webContents);
  }
  function allowed(wc, permission, mediaTypes) {
    if (!isControl(wc)) return false;
    if (permission === 'media') return Array.isArray(mediaTypes) && mediaTypes.length > 0 && mediaTypes.every((t) => t === 'audio');
    return ALLOWED.has(permission);
  }
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback, details) => {
    callback(allowed(wc, permission, details && details.mediaTypes));
  });
  session.defaultSession.setPermissionCheckHandler((wc, permission, _origin, details) => {
    const types = details && details.mediaType ? [details.mediaType] : [];
    return allowed(wc, permission, types);
  });

  function shutdown() {
    wanted = false;
    if (killTimer) { clearTimeout(killTimer); killTimer = null; }
    const proc = child;
    child = null;
    if (proc) { try { proc.kill(); } catch (_) { /* gone */ } }
  }

  return { shutdown, isRunning: () => wanted };
}

module.exports = { setupAi };
