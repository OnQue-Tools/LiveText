'use strict';

const { app, BrowserWindow, ipcMain, screen, dialog, shell, Menu, utilityProcess, MessageChannelMain, safeStorage, session } = require('electron');
const { popupHeight } = require('./popup-size.js');
const { buildDocx } = require('./docx-export.js');
const { createJournal } = require('./journal-file.js');
const path = require('path');
const os = require('os');
const fs = require('fs');
const { isAllowedExternal } = require('./ai/external-links');

let controlWin        = null;
let outputWin         = null;
let editWin           = null;
let helpWin           = null;
let aboutWin          = null;
let startupWin        = null;
let previewWin        = null;
let _lastPrompterSyncPayload = null;
let lastOverlayBounds = { x: 100, y: 800, width: 800, height: 200 };
let pendingStartupMode = null;
let _quitConfirmed     = false;

/* ── Open / focus a singleton popup window ─────────── */
function openPopup({ id, file, width, height, title }) {
  if (id === 'help') {
    if (helpWin && !helpWin.isDestroyed()) { helpWin.focus(); return; }
  } else {
    if (aboutWin && !aboutWin.isDestroyed()) { aboutWin.focus(); return; }
  }

  // Never taller than the work area of the display the popup opens on (laptops at 150% scaling).
  const disp = controlWin && !controlWin.isDestroyed() ? screen.getDisplayMatching(controlWin.getBounds()) : screen.getPrimaryDisplay();
  const win = new BrowserWindow({
    width, height: popupHeight(height, disp.workArea.height, 24),
    title,
    resizable: true,
    minimizable: false,
    maximizable: false,
    parent: controlWin || undefined,
    modal: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(file);
  if (id === 'help')  { helpWin  = win; win.on('closed', () => { helpWin  = null; }); }
  else                { aboutWin = win; win.on('closed', () => { aboutWin = null; }); }
}

/* ── Startup mode picker ───────────────────────────── */

function showStartupPicker() {
  startupWin = new BrowserWindow({
    width: 460,
    height: 400,
    frame: false,
    resizable: false,
    center: true,
    transparent: false,
    backgroundColor: '#0e1117',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  startupWin.setMenuBarVisibility(false);
  startupWin.loadFile('startup.html');
}

ipcMain.on('startup-mode-selected', (_event, mode, remember) => {
  pendingStartupMode = mode;

  if (remember) {
    const settingsPath = path.join(app.getPath('userData'), 'livetext-settings.json');
    try {
      let data = {};
      try { data = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch (_) {}
      data.startupMode = mode;
      fs.writeFileSync(settingsPath, JSON.stringify(data), 'utf8');
    } catch (_) { /* best effort */ }
  }

  if (startupWin && !startupWin.isDestroyed()) {
    startupWin.close();
    startupWin = null;
  }
  createWindows();
});

function createWindows() {
  controlWin = new BrowserWindow({
    width: 900,
    height: 700,
    frame: true,
    show: false,
    alwaysOnTop: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  controlWin.once('ready-to-show', () => {
    controlWin.show();
    controlWin.focus();
  });
  controlWin.loadFile('control.html');

  // Send the startup mode once the control window finishes loading
  controlWin.webContents.once('did-finish-load', () => {
    if (pendingStartupMode) {
      controlWin.webContents.send('set-initial-mode', pendingStartupMode);
    }
  });

  // When the operator closes the control window, kill the output overlay too
  // so it doesn't linger on screen as a ghost.
  controlWin.on('close', (e) => {
    if (!_quitConfirmed) {
      e.preventDefault();
      try { controlWin.webContents.send('confirm-quit'); } catch (_) { _quitConfirmed = true; controlWin.close(); }
      return;
    }
    if (editWin && !editWin.isDestroyed()) editWin.destroy();
    editWin = null;
    if (previewWin && !previewWin.isDestroyed()) previewWin.destroy();
    previewWin = null;
    if (outputWin && !outputWin.isDestroyed()) {
      outputWin.destroy();
    }
    outputWin = null;
  });

  outputWin = new BrowserWindow({
    width: 800,
    height: 200,
    x: 100,
    y: 800,
    frame: false,
    transparent: true,
    hasShadow: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    movable: true,
    minWidth: 1,
    minHeight: 1,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  outputWin.loadFile('output-overlay.html');
  keepOutputOnTop();
}

// macOS: a plain always-on-top window stays behind a Keynote or PowerPoint show, so the output floats at
// the screen-saver level, above both (measured 2026-11-21: their show windows sit at levels 25 and 0).
// skipTransformProcessType keeps LiveText a normal app with its Dock icon: without it Electron turns the
// app into a background (UIElement) app so the window can also cover apps in their own full-screen Space
// (Chrome full screen, e.g. Google Slides), and the Dock icon and menu bar disappear (owner, 2026-11-21).
function keepOutputOnTop() {
  if (!outputWin || outputWin.isDestroyed()) return;
  if (process.platform === 'darwin') {
    outputWin.setAlwaysOnTop(true, 'screen-saver');
    outputWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  } else {
    outputWin.setAlwaysOnTop(true);
  }
}

// macOS uses "simple" fullscreen for the prompter: it fills the display at once, with no new Space
// and no animation (a transparent window can't use native fullscreen there).
function setOutputFullScreen(on) {
  if (!outputWin || outputWin.isDestroyed()) return;
  if (process.platform === 'darwin') outputWin.setSimpleFullScreen(on);
  else outputWin.setFullScreen(on);
}

/* ── Detached edit window ──────────────────────────── */

function openEditWindow() {
  if (editWin && !editWin.isDestroyed()) { editWin.focus(); return; }
  editWin = null; // ensure clean state

  const win = new BrowserWindow({
    width: 900,
    height: 700,
    show: false,
    title: 'LiveText — Edit View',
    parent: controlWin,
    modal: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile('edit.html');
  win.once('ready-to-show', () => { win.show(); win.focus(); });
  win.on('closed', () => { if (editWin === win) editWin = null; });
  editWin = win;
}

// Open the detached edit window
ipcMain.on('open-edit-window', () => openEditWindow());

/* ── Prompter preview popup ────────────────────────── */

function openPrompterPreview() {
  if (previewWin && !previewWin.isDestroyed()) {
    previewWin.focus();
    return;
  }
  previewWin = new BrowserWindow({
    width: 800,
    height: 450,
    title: 'LiveText — Prompter Preview',
    resizable: true,
    movable: true,
    minimizable: true,
    maximizable: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  previewWin.setMenuBarVisibility(false);
  previewWin.loadFile('prompter-preview.html');
  previewWin.once('ready-to-show', () => {
    previewWin.show();
    // Send the last known prompter payload immediately so the window is populated
    if (_lastPrompterSyncPayload) {
      previewWin.webContents.send('prompter-sync', _lastPrompterSyncPayload);
    }
  });
  previewWin.on('closed', () => { previewWin = null; });
}

ipcMain.on('open-prompter-preview', () => openPrompterPreview());

// Renderer confirms quit (after Save / Discard prompt)
ipcMain.on('quit-now', () => {
  _quitConfirmed = true;
  if (controlWin && !controlWin.isDestroyed()) controlWin.close();
});

// Control broadcasts edit → edit window
ipcMain.on('edit-sync-to-edit', (_event, payload) => {
  if (editWin && !editWin.isDestroyed()) {
    editWin.webContents.send('edit-sync', payload);
  }
});

// Edit window broadcasts edit → control
ipcMain.on('edit-sync-to-control', (_event, payload) => {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.webContents.send('edit-sync-incoming', payload);
  }
});

// Edit window requests initial content
ipcMain.on('edit-request-sync', () => {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.webContents.send('edit-request-initial');
  }
});

// Relay overlay updates from control to output
ipcMain.on('overlay-update', (_event, payload) => {
  if (outputWin && !outputWin.isDestroyed()) {
    outputWin.webContents.send('overlay-update', payload);
  }
});

// Relay scroll-to-marker from control to output
ipcMain.on('scroll-to-marker', (_event, id) => {
  if (outputWin && !outputWin.isDestroyed()) {
    outputWin.webContents.send('scroll-to-marker', id);
  }
});

// Relay prompter sync payloads from control to output (and preview)
ipcMain.on('prompter-sync', (_event, payload) => {
  _lastPrompterSyncPayload = payload;
  if (outputWin && !outputWin.isDestroyed()) {
    outputWin.webContents.send('prompter-sync', payload);
  }
  if (previewWin && !previewWin.isDestroyed()) {
    previewWin.webContents.send('prompter-sync', payload);
  }
});

// Output broadcasts its scroll offset → control + edit + preview
ipcMain.on('prompter-offset-broadcast', (_event, offset) => {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.webContents.send('prompter-offset', offset);
  }
  if (editWin && !editWin.isDestroyed()) {
    editWin.webContents.send('prompter-offset', offset);
  }
  if (previewWin && !previewWin.isDestroyed()) {
    previewWin.webContents.send('prompter-offset', offset);
  }
});

// Voice follow: control -> output (and preview)
ipcMain.on('prompter-follow', (_event, msg) => {
  if (outputWin && !outputWin.isDestroyed()) {
    outputWin.webContents.send('prompter-follow', msg);
  }
  if (previewWin && !previewWin.isDestroyed()) {
    previewWin.webContents.send('prompter-follow', msg);
  }
});

// Voice follow: output reports its word, manual-move count and word count -> control
ipcMain.on('prompter-follow-state-broadcast', (_event, state) => {
  if (controlWin && !controlWin.isDestroyed()) {
    controlWin.webContents.send('prompter-follow-state', state);
  }
});

// Control tells output to jump to a specific offset
ipcMain.on('prompter-set-offset', (_event, offset) => {
  if (outputWin && !outputWin.isDestroyed()) {
    outputWin.webContents.send('prompter-set-offset', offset);
  }
});

// Switch output window between overlay mode (small, always-on-top) and
// full-screen prompter mode.
ipcMain.handle('switch-output-mode', async (_event, mode, displayId) => {
  if (!outputWin || outputWin.isDestroyed()) return;
  if (mode === 'prompter') {
    lastOverlayBounds = outputWin.getBounds();
    // Tell the existing output renderer to switch to prompter mode
    outputWin.webContents.send('set-output-mode', 'prompter');
    setTimeout(() => {
      if (displayId) {
        const displays = screen.getAllDisplays();
        const target = displays.find(d => d.id === displayId);
        if (target) outputWin.setBounds(target.bounds);
      }
      setOutputFullScreen(true);
      keepOutputOnTop();
    }, 150);
  } else {
    // overlay — restore compact window
    setOutputFullScreen(false);
    keepOutputOnTop();
    outputWin.setBounds(lastOverlayBounds);
    outputWin.webContents.send('set-output-mode', 'overlay');
  }
});

// Return list of connected displays to control window
ipcMain.handle('get-displays', () => {
  return screen.getAllDisplays().map((d, idx) => ({
    id: d.id,
    label: `Display ${idx + 1} — ${d.bounds.width}×${d.bounds.height} @ (${d.bounds.x},${d.bounds.y})`,
    bounds: d.bounds
  }));
});

// Reposition and resize the output window
ipcMain.handle('reposition-output', (_event, bounds) => {
  if (outputWin && !outputWin.isDestroyed()) {
    const w = Math.max(1, Math.round(bounds.width));
    const h = Math.max(1, Math.round(bounds.height));
    const x = Math.round(bounds.x);
    const y = Math.round(bounds.y);
    // Frameless + transparent window: use setBounds (no frame insets to account for)
    outputWin.setBounds({ x, y, width: w, height: h });
    lastOverlayBounds = { x, y, width: w, height: h };
  }
});

// Read back the actual output window bounds (in logical DIP coordinates)
// so the control panel can reflect where the window really is.
ipcMain.handle('get-output-bounds', () => {
  if (outputWin && !outputWin.isDestroyed()) {
    return outputWin.getBounds();
  }
  return lastOverlayBounds;
});

// Import a .docx file → return cleaned HTML (paragraphs only, no inline styles)
ipcMain.handle('import-docx', async () => {
  const parentWin = controlWin && !controlWin.isDestroyed() ? controlWin : undefined;
  const { canceled, filePaths } = await dialog.showOpenDialog(parentWin, {
    title: 'Import Word Document',
    properties: ['openFile'],
    filters: [{ name: 'Word Document', extensions: ['docx'] }]
  });
  if (canceled || !filePaths || !filePaths[0]) return { success: false, canceled: true };

  try {
    const mammoth = require('mammoth');
    const buffer  = fs.readFileSync(filePaths[0]);
    // Convert to HTML preserving only basic structure (paragraphs, line breaks,
    // bold, italic, underline). Strip all inline styles, font sizes, margins,
    // etc. so the imported text uses LiveText's font-size / typography settings.
    const result  = await mammoth.convertToHtml(
      { buffer },
      {
        styleMap: [
          "p[style-name='Heading 1'] => p:fresh",
          "p[style-name='Heading 2'] => p:fresh",
          "p[style-name='Heading 3'] => p:fresh"
        ]
      }
    );
    return { success: true, html: result.value || '', filename: path.basename(filePaths[0]) };
  } catch (err) {
    console.error('[import-docx] error:', err);
    return { success: false, error: err.message };
  }
});

// Session Log on disk, entry by entry: Documents\LiveText\Journal, one file per session.
// LIVETEXT_JOURNAL_DIR sends it elsewhere (tests).
let journal = null;
ipcMain.handle('journal-append', (_event, entry) => {
  if (!journal) {
    const dir = process.env.LIVETEXT_JOURNAL_DIR || path.join(app.getPath('documents'), 'LiveText', 'Journal');
    journal = createJournal({ dir });
  }
  return journal.append(entry);
});

// Export session transcript as TXT or DOCX
ipcMain.handle('export-session', async (_event, { content, format, filename }) => {
  const ext = format === 'docx' ? 'docx' : 'txt';
  const safeFilename = (filename || 'livetext-session').replace(/[<>:"/\\|?*]/g, '_');

  const { canceled, filePath } = await dialog.showSaveDialog(controlWin, {
    defaultPath: `${safeFilename}.${ext}`,
    filters: format === 'docx'
      ? [{ name: 'Word Document', extensions: ['docx'] }]
      : [{ name: 'Text File', extensions: ['txt'] }]
  });

  if (canceled || !filePath) return { success: false };

  try {
    if (format === 'txt') {
      fs.writeFileSync(filePath, content, 'utf8');
    } else {
      fs.writeFileSync(filePath, await buildDocx(content));
    }
    return { success: true };
  } catch (err) {
    console.error('[export-session] error:', err);
    return { success: false, error: err.message };
  }
});

// Save full project state (HTML + markers + settings) as JSON .ltproj
ipcMain.handle('save-project', async (_event, data) => {
  const safe = ((data && data.filename) || 'livetext-project').replace(/[<>:"/\\|?*]/g, '_');
  const { canceled, filePath } = await dialog.showSaveDialog(controlWin, {
    title: 'Save LiveText Project',
    defaultPath: `${safe}.ltproj`,
    filters: [{ name: 'LiveText Project', extensions: ['ltproj'] }]
  });
  if (canceled || !filePath) return { success: false, canceled: true };
  try {
    const json = JSON.stringify(data && data.project ? data.project : {}, null, 2);
    fs.writeFileSync(filePath, json, 'utf8');
    return { success: true, filePath };
  } catch (err) {
    console.error('[save-project] error:', err);
    return { success: false, error: err.message };
  }
});

// Load a .ltproj project file
ipcMain.handle('load-project', async () => {
  const parentWin = controlWin && !controlWin.isDestroyed() ? controlWin : undefined;
  const { canceled, filePaths } = await dialog.showOpenDialog(parentWin, {
    title: 'Open LiveText Project',
    properties: ['openFile'],
    filters: [{ name: 'LiveText Project', extensions: ['ltproj', 'json'] }]
  });
  if (canceled || !filePaths || !filePaths[0]) return { success: false, canceled: true };
  try {
    const raw = fs.readFileSync(filePaths[0], 'utf8');
    const project = JSON.parse(raw);
    return { success: true, project, filePath: filePaths[0] };
  } catch (err) {
    console.error('[load-project] error:', err);
    return { success: false, error: err.message };
  }
});

app.whenReady().then(() => {
  // Always go straight to the main window — the in-app wizard handles mode selection
  createWindows();

  // AI captions are an add-on: if their setup fails, LiveText (and its menu) still starts.
  let ai = null;
  let models = null; // for the engine choice in later tasks
  try {
    const { setupModels } = require('./ai/main-models');
    const { createModelStore, modelsRoot } = require('./ai/model-store');
    const store = createModelStore({ root: modelsRoot({ platform: process.platform, env: process.env, homedir: os.homedir() }) });
    store.cleanup();
    let modelsFetch = fetch;
    let devListFile;
    if (!app.isPackaged) {
      // Dev only: LIVETEXT_MODEL_LIST=<path> reads the list from a file, and licence texts come from model-list/licences.
      devListFile = process.env.LIVETEXT_MODEL_LIST || undefined;
      const licenceUrl = /^https:\/\/onque\.io\/downloads\/livetext-licence-([A-Za-z0-9_.-]+)\.txt$/;
      modelsFetch = async (url, opts) => {
        const m = licenceUrl.exec(String(url));
        if (m) return new Response(fs.readFileSync(path.join(__dirname, 'model-list', 'licences', m[1] + '.txt')));
        return fetch(url, opts);
      };
    }
    models = setupModels({
      ipcMain, fetch: modelsFetch, fs, store, appVersion: app.getVersion(),
      utilityProcess,
      paths: {
        listCache: path.join(app.getPath('userData'), 'ai', 'models-list.json'), devListFile,
        engineHost: path.join(__dirname, 'ai', 'engine-host.js'),
        speedClip: path.join(__dirname, 'ai', 'assets', 'speed-check-16k.wav')
      },
      getControlWin: () => controlWin,
      isCaptionsRunning: () => !!(ai && ai.isRunning && ai.isRunning())
    });
  } catch (err) {
    console.error('[models] setup failed, offline language downloads are unavailable:', err);
  }
  try {
    const { setupAi } = require('./ai/main-ai');
    const aiWorkDir = path.join(app.getPath('userData'), 'ai');
    ai = setupAi({
      ipcMain, utilityProcess, MessageChannelMain, safeStorage, session,
      getControlWin: () => controlWin,
      models,
      paths: {
        engineHost: path.join(__dirname, 'ai', 'engine-host.js'),
        workDir: aiWorkDir,
        keyFile: path.join(aiWorkDir, 'soniox-key.bin')
      }
    });
  } catch (err) {
    console.error('[ai] setup failed, AI captions are unavailable:', err);
  }
  app.on('will-quit', () => { if (ai) ai.shutdown(); });

  // ── Native application menu with Help ─────────────
  const menuTemplate = [
    {
      label: 'LiveText',
      submenu: [
        { label: 'About LiveText', click: () => openPopup({ id: 'about', file: 'about.html', width: 460, height: 820, title: 'About LiveText' }) },
        { type: 'separator' },
        {
          label: 'Run Setup Wizard…',
          click: () => {
            if (controlWin && !controlWin.isDestroyed()) {
              controlWin.webContents.send('run-wizard');
            }
          }
        },
        { type: 'separator' },
        {
          label: 'Save Project…',
          accelerator: 'CmdOrCtrl+S',
          click: () => { if (controlWin && !controlWin.isDestroyed()) controlWin.webContents.send('menu-save-project'); }
        },
        {
          label: 'Open Project…',
          accelerator: 'CmdOrCtrl+O',
          click: () => { if (controlWin && !controlWin.isDestroyed()) controlWin.webContents.send('menu-open-project'); }
        },
        {
          label: 'Import Word Document…',
          click: () => { if (controlWin && !controlWin.isDestroyed()) controlWin.webContents.send('menu-import-docx'); }
        },
        { type: 'separator' },
        ...(process.platform === 'darwin' ? [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }] : []),
        { role: 'quit', label: 'Quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' }, { role: 'redo' }, { type: 'separator' },
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }
      ]
    },
    ...(process.platform === 'darwin' ? [{ role: 'windowMenu' }] : []),
    {
      label: 'Help',
      submenu: [
        {
          label: 'User Guide',
          accelerator: 'CmdOrCtrl+F1',
          click: () => openPopup({ id: 'help', file: 'help.html', width: 700, height: 560, title: 'LiveText — User Guide' })
        },
        { type: 'separator' },
        { label: 'Visit onque.io', click: () => shell.openExternal('https://onque.io') }
      ]
    }
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate));

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindows();
  });
});

// Closing the control window asks "Quit?" first, so it quits on every system, macOS included.
app.on('window-all-closed', () => {
  app.quit();
});

// Open URLs safely in the default browser
ipcMain.handle('open-external', (_event, url) => {
  if (isAllowedExternal(url)) shell.openExternal(url);
});

// The About window shows the version from package.json
ipcMain.handle('app-version', () => app.getVersion());

// Open help / about popup windows from renderer
ipcMain.on('open-help',  () => openPopup({ id: 'help',  file: 'help.html',  width: 700, height: 560, title: 'LiveText — User Guide' }));
ipcMain.on('open-about', () => openPopup({ id: 'about', file: 'about.html', width: 460, height: 820, title: 'About LiveText' }));
