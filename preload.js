'use strict';

const { contextBridge, ipcRenderer } = require('electron');

// ── AI captions plumbing (kept in the preload world) ──
let aiPort = null;
const aiListeners = [];
function aiDeliver(msg) {
  for (const cb of aiListeners) { try { cb(msg); } catch (err) { console.error('[ai] onEvent listener failed', err); } }
}
ipcRenderer.on('ai-port', (e) => {
  if (aiPort) { try { aiPort.close(); } catch (_) { /* already closed */ } }
  aiPort = e.ports[0];
  aiPort.onmessage = (ev) => aiDeliver(ev.data);
  if (aiPort.start) aiPort.start();
});
ipcRenderer.on('ai-main-status', (_e, payload) => aiDeliver({ type: 'status', ...payload }));

contextBridge.exposeInMainWorld('electronAPI', {
  // Control → Main → Output
  sendOverlay: (payload) => {
    ipcRenderer.send('overlay-update', payload);
  },

  // Output listens for overlay updates forwarded by Main
  onOverlayUpdate: (callback) => {
    ipcRenderer.on('overlay-update', (_event, payload) => callback(payload));
  },

  // Control fetches connected display list
  getDisplays: () => ipcRenderer.invoke('get-displays'),

  // Control repositions the output window
  repositionOutput: (bounds) => ipcRenderer.invoke('reposition-output', bounds),

  // Read back actual output window position (accounts for DPI/OS adjustments)
  getOutputBounds: () => ipcRenderer.invoke('get-output-bounds'),

  // Control exports the session transcript
  exportSession: (data) => ipcRenderer.invoke('export-session', data),
  journalAppend: (entry) => ipcRenderer.invoke('journal-append', entry),

  // Control imports a .docx Word document
  importDocx: () => ipcRenderer.invoke('import-docx'),

  // Project save/load (.ltproj JSON)
  saveProject: (data) => ipcRenderer.invoke('save-project', data),
  loadProject: ()     => ipcRenderer.invoke('load-project'),

  // Open a URL in the system default browser
  openExternal: (url) => ipcRenderer.invoke('open-external', url),

  // Open help / about popup windows
  openHelp:  () => ipcRenderer.send('open-help'),
  openAbout: () => ipcRenderer.send('open-about'),

  // The app's version (app.getVersion(), from package.json), for the About window
  getAppVersion: () => ipcRenderer.invoke('app-version'),

  // Switch output window between overlay and prompter modes
  switchOutputMode: (mode, displayId) => ipcRenderer.invoke('switch-output-mode', mode, displayId),

  // Scroll the output window to a specific marker anchor
  scrollOutputToMarker: (id) => ipcRenderer.send('scroll-to-marker', id),

  // Output listens for scroll-to-marker
  onScrollToMarker: (callback) => {
    ipcRenderer.on('scroll-to-marker', (_event, id) => callback(id));
  },

  // Control sends prompter sync payload to output
  sendPrompterSync: (payload) => ipcRenderer.send('prompter-sync', payload),
  onPrompterSync:   (cb)      => ipcRenderer.on('prompter-sync', (_e, p) => cb(p)),

  // Output listens for mode switch from main
  onSetOutputMode: (callback) => {
    ipcRenderer.on('set-output-mode', (_event, mode) => callback(mode));
  },

  // Startup mode picker
  selectStartupMode: (mode, remember) => ipcRenderer.send('startup-mode-selected', mode, remember),

  // Control listens for initial mode from startup dialog
  onInitialMode: (callback) => {
    ipcRenderer.on('set-initial-mode', (_event, mode) => callback(mode));
  },

  // Output broadcasts its current scroll offset to control + edit
  broadcastScrollOffset: (offset) => ipcRenderer.send('prompter-offset-broadcast', offset),
  onScrollOffset:        (cb)     => ipcRenderer.on('prompter-offset', (_e, o) => cb(o)),

  // Control tells output to jump to a specific offset
  setPrompterOffset: (offset) => ipcRenderer.send('prompter-set-offset', offset),
  onSetOffset:       (cb)     => ipcRenderer.on('prompter-set-offset', (_e, o) => cb(o)),

  // Voice follow: control sends the word the presenter is at; output reports where it is
  sendPrompterFollow:    (msg) => ipcRenderer.send('prompter-follow', msg),
  onPrompterFollow:      (cb)  => ipcRenderer.on('prompter-follow', (_e, m) => cb(m)),
  broadcastFollowState:  (st)  => ipcRenderer.send('prompter-follow-state-broadcast', st),
  onFollowState:         (cb)  => ipcRenderer.on('prompter-follow-state', (_e, s) => cb(s)),

  // Prompter preview popup
  openPrompterPreview: () => ipcRenderer.send('open-prompter-preview'),

  // Detached edit window controls
  openEditWindow:       ()         => ipcRenderer.send('open-edit-window'),
  broadcastEdit:        (payload)  => ipcRenderer.send('edit-sync-to-edit', payload),
  broadcastEditReverse: (payload)  => ipcRenderer.send('edit-sync-to-control', payload),
  onEditIncoming:       (cb)       => ipcRenderer.on('edit-sync-incoming', (_e, p) => cb(p)),
  onEditSync:           (cb)       => ipcRenderer.on('edit-sync', (_e, p) => cb(p)),
  requestEditSync:      ()         => ipcRenderer.send('edit-request-sync'),
  onEditRequest:        (cb)       => ipcRenderer.on('edit-request-initial', () => cb()),

  // Setup wizard re-run trigger
  onRunWizard: (cb) => ipcRenderer.on('run-wizard', () => cb()),

  // Menu-triggered file operations (Save / Open / Import from native menu)
  onMenuSaveProject: (cb) => ipcRenderer.on('menu-save-project', () => cb()),
  onMenuOpenProject: (cb) => ipcRenderer.on('menu-open-project', () => cb()),
  onMenuImportDocx:  (cb) => ipcRenderer.on('menu-import-docx',  () => cb()),

  // Quit confirmation flow
  onConfirmQuit: (cb) => ipcRenderer.on('confirm-quit', () => cb()),
  quitNow:       ()  => ipcRenderer.send('quit-now'),

  // AI captions. The MessagePort stays inside this preload world.
  ai: {
    start:       (opts) => ipcRenderer.invoke('ai-start', opts),
    stop:        ()     => ipcRenderer.invoke('ai-stop'),
    pushAudio:   (samples, sampleRate, capturedAt) => {
      if (aiPort) aiPort.postMessage({ type: 'audio', samples, sampleRate, capturedAt });
    },
    onEvent:     (cb) => { if (typeof cb === 'function') aiListeners.push(cb); },
    setKey:      (key) => ipcRenderer.invoke('ai-key-set', key),
    clearKey:    ()    => ipcRenderer.invoke('ai-key-clear'), // Promise<{ ok }>; ok false if the key file could not be removed
    keyStatus:   ()    => ipcRenderer.invoke('ai-key-status'),
    precheck:    (opts) => ipcRenderer.invoke('ai-precheck', opts)
  },
  models: {
    state:      (opts)           => ipcRenderer.invoke('models-state', opts),
    download:   (id, language)   => ipcRenderer.invoke('models-download', { id, language }),
    checkSpeed: (id, language)   => ipcRenderer.invoke('models-speed', { id, language }),
    cancel:     ()               => ipcRenderer.invoke('models-cancel'),
    remove:     (id)             => ipcRenderer.invoke('models-remove', { id }),
    onProgress: (cb) => { if (typeof cb === 'function') ipcRenderer.on('models-progress', (_e, p) => cb(p)); }
  }
});
