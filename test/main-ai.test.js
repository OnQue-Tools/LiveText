'use strict';
// main-ai.js with fake Electron parts: engine process exits and the engine used on restart.
const test = require('node:test');
const assert = require('node:assert');
const EventEmitter = require('events');
const os = require('os');
const path = require('path');
const { setupAi } = require('../ai/main-ai');

function setup(opts = {}) {
  const state = { busy: null };
  const model = (id, language) => ({ id, version: '1', dir: '/m/' + id, kind: 'transducer', config: {}, textCase: 'as-is', language, languageValue: language === 'es' ? 'es-US' : null });
  const table = { 'he-x:he': { ok: true, model: model('he-x', 'he') }, 'multi:es': { ok: true, model: model('multi', 'es') }, 'gone:he': { ok: false, code: 'model-missing' } };
  const models = opts.noModels ? null : { busy: () => state.busy, resolve: (id, lang) => table[id + ':' + lang] || { ok: false, code: 'model-unknown' } };
  const forks = [];
  const statuses = [];
  const handlers = {};
  const utilityProcess = {
    fork() {
      const p = new EventEmitter();
      p.posted = [];
      p.postMessage = (m) => p.posted.push(m);
      p.kill = () => { p.killed = true; };
      forks.push(p);
      return p;
    },
  };
  const win = {
    isDestroyed: () => false,
    webContents: { send: (_ch, payload) => statuses.push(payload), postMessage: () => {} },
  };
  const ai = setupAi({
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    utilityProcess,
    MessageChannelMain: class { constructor() { this.port1 = {}; this.port2 = {}; } },
    safeStorage: { isEncryptionAvailable: () => false }, // the key stays in memory
    session: { defaultSession: { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    getControlWin: () => win,
    models,
    paths: {
      engineHost: 'engine-host.js', workDir: '/w',
      keyFile: path.join(os.tmpdir(), 'lt-main-ai-test-' + process.pid + '-no-such-key.bin'),
    },
  });
  const startCfg = (p) => p.posted.filter((m) => m.type === 'start').pop().config;
  return { ai, forks, statuses, handlers, startCfg, state };
}

test('an engine exit with code 0 while running counts as a crash and restarts', () => {
  const t = setup();
  assert.deepStrictEqual(t.handlers['ai-start'](null, { engine: 'builtin', language: 'he', modelId: 'he-x', names: [] }), { ok: true });
  assert.strictEqual(t.forks.length, 1);
  t.forks[0].emit('exit', 0);
  assert.strictEqual(t.forks.length, 2);
  assert.deepStrictEqual(t.statuses, [{ state: 'restarting' }]);
  assert.strictEqual(t.startCfg(t.forks[1]).engine, 'builtin');
});

test('the third exit within a minute gives up with an error, whatever the exit code', () => {
  const t = setup();
  t.handlers['ai-start'](null, { engine: 'builtin', language: 'he', modelId: 'he-x', names: [] });
  t.forks[0].emit('exit', 0);
  t.forks[1].emit('exit', 1);
  t.forks[2].emit('exit', 0);
  assert.strictEqual(t.forks.length, 3);
  assert.deepStrictEqual(t.statuses, [
    { state: 'restarting' }, { state: 'restarting' }, { state: 'error', detail: 'Engine crashed repeatedly' },
  ]);
});

test('an exit after ai-stop is not a crash', () => {
  const t = setup();
  t.handlers['ai-start'](null, { engine: 'builtin', language: 'he', modelId: 'he-x', names: [] });
  t.handlers['ai-stop']();
  t.forks[0].emit('exit', 0);
  assert.strictEqual(t.forks.length, 1);
  assert.deepStrictEqual(t.statuses, []);
  t.ai.shutdown();
});

test('after the engine host reports a fallback, a crash restart uses the built-in engine', () => {
  const t = setup();
  assert.strictEqual(t.handlers['ai-key-set'](null, 'snx-test-key').ok, true);
  t.handlers['ai-start'](null, { engine: 'soniox', names: ['גיא'] });
  assert.strictEqual(t.startCfg(t.forks[0]).engine, 'soniox');
  t.forks[0].emit('message', { type: 'engine', engine: 'builtin' });
  t.forks[0].emit('exit', 1);
  const cfg = t.startCfg(t.forks[1]);
  assert.strictEqual(cfg.engine, 'builtin');
  assert.strictEqual('apiKey' in cfg, false);
  assert.deepStrictEqual(cfg.names, ['גיא']);
  // The operator's next Start uses the engine they choose again.
  t.handlers['ai-stop']();
  t.handlers['ai-start'](null, { engine: 'soniox', names: [] });
  assert.strictEqual(t.startCfg(t.forks[1]).engine, 'soniox');
  t.ai.shutdown();
});

test('an engine report from a process that is no longer current is ignored', () => {
  const t = setup();
  t.handlers['ai-key-set'](null, 'snx-test-key');
  t.handlers['ai-start'](null, { engine: 'soniox', names: [] });
  const old = t.forks[0];
  old.emit('exit', 1);                                    // restarted as forks[1], still Soniox
  old.emit('message', { type: 'engine', engine: 'builtin' });
  t.forks[1].emit('exit', 1);
  assert.strictEqual(t.startCfg(t.forks[2]).engine, 'soniox');
  t.ai.shutdown();
});

const B = { engine: 'builtin', language: 'he', modelId: 'he-x', names: [] };

test('start is refused while a download runs', () => {
  const t = setup();
  t.state.busy = 'download';
  assert.deepStrictEqual(t.handlers['ai-start'](null, B),
    { ok: false, code: 'download-busy', error: 'Finish or cancel the download first' });
  assert.strictEqual(t.forks.length, 0);
  t.state.busy = 'speed';
  assert.strictEqual(t.handlers['ai-start'](null, B).code, 'speed-busy');
  assert.strictEqual(t.forks.length, 0);
});

test('builtin start sends the resolved model and language', () => {
  const t = setup();
  assert.deepStrictEqual(t.handlers['ai-start'](null, { ...B, language: 'es', modelId: 'multi', names: ['x'] }), { ok: true });
  const cfg = t.startCfg(t.forks[0]);
  assert.strictEqual(cfg.engine, 'builtin');
  assert.strictEqual(cfg.language, 'es');
  assert.strictEqual(cfg.offline.languageValue, 'es-US');
  assert.deepStrictEqual(cfg.names, ['x']);
  assert.strictEqual('modelDir' in cfg, false);
});

test('a bad language is treated as he; a missing model id refuses with no-model', () => {
  const t = setup();
  assert.strictEqual(t.handlers['ai-start'](null, { ...B, language: 'EN-us!' }).ok, true);
  assert.strictEqual(t.startCfg(t.forks[0]).language, 'he');
  assert.strictEqual(t.handlers['ai-start'](null, { engine: 'builtin', language: 'he', names: [] }).code, 'no-model');
});

test('soniox start carries an offline fallback when one resolves', () => {
  const t = setup();
  t.handlers['ai-key-set'](null, 'snx-test-key');
  assert.strictEqual(t.handlers['ai-start'](null, { engine: 'soniox', language: 'es', modelId: 'multi', names: [] }).ok, true);
  const cfg = t.startCfg(t.forks[0]);
  assert.strictEqual(cfg.engine, 'soniox');
  assert.strictEqual(cfg.language, 'es');
  assert.strictEqual(cfg.offline.id, 'multi');
  assert.strictEqual(cfg.apiKey, 'snx-test-key');
});

test('soniox start without an offline model still starts, with offline null', () => {
  const t = setup();
  t.handlers['ai-key-set'](null, 'snx-test-key');
  assert.strictEqual(t.handlers['ai-start'](null, { engine: 'soniox', language: 'fr', names: [] }).ok, true);
  assert.strictEqual(t.startCfg(t.forks[0]).offline, null);
  const t2 = setup({ noModels: true });
  t2.handlers['ai-key-set'](null, 'snx-test-key');
  assert.strictEqual(t2.handlers['ai-start'](null, { engine: 'soniox', language: 'he', names: [] }).ok, true);
  assert.strictEqual(t2.handlers['ai-start'](null, B).code, 'no-model');
});

test('soniox without a key is refused with no-key', () => {
  const t = setup();
  assert.strictEqual(t.handlers['ai-start'](null, { engine: 'soniox', language: 'he', names: [] }).code, 'no-key');
});

test('precheck reports model-missing and ok, and starts nothing', () => {
  const t = setup();
  const r = t.handlers['ai-precheck'](null, { ...B, modelId: 'gone' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(r.code, 'model-missing');
  assert.deepStrictEqual(t.handlers['ai-precheck'](null, B), { ok: true });
  assert.strictEqual(t.forks.length, 0);
});

test('isRunning follows start and stop', () => {
  const t = setup();
  assert.strictEqual(t.ai.isRunning(), false);
  t.handlers['ai-start'](null, B);
  assert.strictEqual(t.ai.isRunning(), true);
  t.handlers['ai-stop']();
  assert.strictEqual(t.ai.isRunning(), false);
});

test('a crash restart after a fallback keeps the offline model and language', () => {
  const t = setup();
  t.handlers['ai-key-set'](null, 'snx-test-key');
  t.handlers['ai-start'](null, { engine: 'soniox', language: 'es', modelId: 'multi', names: [] });
  t.forks[0].emit('message', { type: 'engine', engine: 'builtin' });
  t.forks[0].emit('exit', 1);
  const cfg = t.startCfg(t.forks[1]);
  assert.strictEqual(cfg.engine, 'builtin');
  assert.strictEqual(cfg.offline.id, 'multi');
  assert.strictEqual(cfg.language, 'es');
});
