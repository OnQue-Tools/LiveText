'use strict';
// main-models.js with fake Electron parts, fake fetch, a real temp-dir store and a fake clock.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { createModelStore } = require('../ai/model-store');
const { parseModelList } = require('../ai/model-list');
const { setupModels } = require('../ai/main-models');

const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const HF = 'https://huggingface.co/o/r/resolve/' + 'a'.repeat(40) + '/';
const MIN = 60000;
const LIST_URL = 'https://onque.io/downloads/livetext-models.json';

const FILE_BODIES = {
  'encoder.onnx': Buffer.from('enc-bytes'), 'decoder.onnx': Buffer.from('dec-bytes'),
  'joiner.onnx': Buffer.from('join-bytes'), 'tokens.txt': Buffer.from('tok'), 'LICENCE.txt': Buffer.from('MIT text'),
};

function rawEntry(id, version, over = {}) {
  return {
    id, version, kind: 'transducer', tier: 'light', languages: { en: null, fr: null },
    files: Object.entries(FILE_BODIES).map(([name, b]) => ({ name, url: HF + name, size: b.length, sha256: sha(b) })),
    config: { featureDim: 80, encoder: 'encoder.onnx', decoder: 'decoder.onnx', joiner: 'joiner.onnx', tokens: 'tokens.txt' },
    source: { name: 'src', url: 'https://example.com/src' },
    licence: { name: 'MIT', url: 'https://example.com/mit', file: 'LICENCE.txt' },
    downloadMB: 1, memoryMB: 100, ...over,
  };
}
const listOf = (...models) => ({ schema: 1, models, languages: [] });

function setup(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-'));
  const store = createModelStore({ root: path.join(dir, 'models') });
  const handlers = {};
  const events = [];
  const calls = [];
  const clock = { t: 1000000 };
  const state = { list: opts.list === undefined ? listOf() : opts.list, running: false, listFail: null, noFiles: false, hang: false };
  const fetch = async (url, o = {}) => {
    calls.push({ url, headers: o.headers });
    if (url === LIST_URL) {
      if (state.listFail === 'network') throw new Error('ENOTFOUND');
      if (state.listFail === 'html') return new Response('<html>login</html>', { status: 200, headers: { 'content-type': 'text/html' } });
      if (state.listFail === 'big') return new Response('x'.repeat(1048576 + 10), { status: 200 });
      return new Response(JSON.stringify(state.list), { status: 200 });
    }
    if (state.hang) {
      return new Promise((_, reject) => {
        if (o.signal) o.signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    }
    const name = decodeURIComponent(url.split('/').pop());
    if (FILE_BODIES[name] && !state.noFiles) return new Response(FILE_BODIES[name], { status: 200 });
    return new Response('nope', { status: 404 });
  };
  const win = { isDestroyed: () => false, webContents: { send: (ch, p) => events.push([ch, p]) } };
  const paths = { listCache: path.join(dir, 'ai', 'models-list.json'), ...(opts.paths || {}) };
  const svc = setupModels({
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    fetch, fs, store, paths, appVersion: '1.1.0', utilityProcess: fakeUtility({}),
    getControlWin: () => win, isCaptionsRunning: () => state.running,
    now: () => clock.t,
  });
  const st = (o) => handlers['models-state'](null, o);
  return { dir, store, handlers, events, calls, clock, state, svc, st };
}

function install(t, id, version) {
  const entry = parseModelList(listOf(rawEntry(id, version)), { knownKinds: ['transducer'], maxSchema: 1 }).models[0];
  const partial = t.store.freshPartial(id, version);
  for (const f of entry.files) fs.writeFileSync(path.join(partial, f.name), FILE_BODIES[f.name]);
  t.store.finalize(id, version, entry);
}

const listCalls = (t) => t.calls.filter((c) => c.url === LIST_URL);
async function until(fn) { for (let i = 0; i < 300 && !fn(); i++) await new Promise((r) => setTimeout(r, 10)); }

test('fetches once per 10 minutes and caches', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  const s = await t.st({ refresh: true });
  assert.equal(listCalls(t).length, 1);
  assert.equal(s.listStatus.source, 'online');
  assert.equal(s.listStatus.error, null);
  assert.deepEqual(s.models.map((m) => m.id), ['m1']);
  assert.equal(s.models[0].status, 'available');
  const cached = JSON.parse(fs.readFileSync(t.dir + '/ai/models-list.json', 'utf8'));
  assert.equal(cached.raw.models.length, 1);
  assert.ok(cached.fetchedAt);
  assert.deepEqual(listCalls(t)[0].headers, { 'User-Agent': 'LiveText/1.1.0' });
  await t.st({ refresh: true });
  assert.equal(listCalls(t).length, 1, 'within 10 minutes: no refetch');
  t.clock.t += 10 * MIN;
  await t.st({ refresh: false });
  assert.equal(listCalls(t).length, 1, 'no refresh flag: no fetch');
  await t.st({ refresh: true });
  assert.equal(listCalls(t).length, 2);
});

test('never fetches while captions run', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  t.state.running = true;
  const s = await t.st({ refresh: true });
  assert.equal(listCalls(t).length, 0);
  assert.equal(s.running, true);
  assert.equal(s.listStatus.source, 'none');
});

test('HTML page instead of the list keeps the cache', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  t.clock.t += 11 * MIN;
  t.state.listFail = 'html';
  const s = await t.st({ refresh: true });
  assert.equal(s.listStatus.error, 'malformed');
  assert.equal(s.listStatus.source, 'cache');
  assert.deepEqual(s.models.map((m) => m.id), ['m1']);
  const cached = JSON.parse(fs.readFileSync(t.dir + '/ai/models-list.json', 'utf8'));
  assert.equal(cached.raw.models.length, 1, 'cache untouched');
});

test('an oversize body or a list without models never replaces the cache', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  t.clock.t += 11 * MIN;
  t.state.listFail = 'big';
  assert.equal((await t.st({ refresh: true })).listStatus.error, 'malformed');
  t.clock.t += 11 * MIN;
  t.state.listFail = null;
  t.state.list = { schema: 1 };
  const s = await t.st({ refresh: true });
  assert.equal(s.listStatus.error, 'malformed');
  assert.deepEqual(s.models.map((m) => m.id), ['m1']);
});

test('a newer schema is reported and the cache kept', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  t.clock.t += 11 * MIN;
  t.state.list = { schema: 2, models: [] };
  const s = await t.st({ refresh: true });
  assert.equal(s.listStatus.error, 'newer-schema');
  assert.deepEqual(s.models.map((m) => m.id), ['m1']);
});

test('no cache and no network shows installed models only', async () => {
  const t = setup();
  install(t, 'm1', '1');
  t.state.listFail = 'network';
  const s = await t.st({ refresh: true });
  assert.equal(s.listStatus.source, 'none');
  assert.equal(s.listStatus.error, 'unreachable');
  assert.deepEqual(s.models.map((m) => [m.id, m.status]), [['m1', 'installed']]);
  assert.equal(s.models[0].entry, null);
  assert.equal(s.models[0].facts.tier, 'light');
});

test('the cache is read after a restart', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  const t2 = setup({ paths: { listCache: t.dir + '/ai/models-list.json' } });
  const s = await t2.st({ refresh: false });
  assert.equal(s.listStatus.source, 'cache');
  assert.deepEqual(s.models.map((m) => m.id), ['m1']);
});

test('installed old version stays usable when the list has a newer one', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '2')) });
  install(t, 'm1', '1');
  const s = await t.st({ refresh: true });
  assert.equal(s.models[0].status, 'update');
  assert.equal(s.models[0].entry.version, '2');
  const r = t.svc.resolve('m1', 'en');
  assert.equal(r.ok, true);
  assert.equal(r.model.version, '1');
});

test('withdrawn installed model keeps working with its note', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1', { withdrawn: true, withdrawnNote: 'bad licence' }), rawEntry('gone', '1', { withdrawn: true })) });
  install(t, 'm1', '1');
  const s = await t.st({ refresh: true });
  assert.deepEqual(s.models.map((m) => m.id), ['m1'], 'a withdrawn model that is not installed is left out');
  assert.equal(s.models[0].status, 'withdrawn');
  assert.equal(s.models[0].withdrawnNote, 'bad licence');
  assert.equal(t.svc.resolve('m1', 'en').ok, true);
});

test('a withdrawn version with a current replacement updates in place', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1', { withdrawn: true, withdrawnNote: 'bad licence' }), rawEntry('m1', '2')) });
  install(t, 'm1', '1');
  let s = await t.st({ refresh: true });
  assert.equal(s.models[0].status, 'withdrawn');
  assert.equal(s.models[0].entry.version, '2', 'the view carries the current entry the Update button downloads');
  const { sections } = require('../ai/model-rows');
  assert.deepEqual(sections(s, 'en').find((x) => x.code === 'en').rows[0].actions, ['remove', 'update']);
  assert.deepEqual(await t.handlers['models-download'](null, { id: 'm1', language: 'en' }), { ok: true });
  await until(() => t.events.some(([, p]) => p.id === 'm1' && (p.phase === 'done' || p.phase === 'error')));
  assert.ok(t.events.some(([, p]) => p.id === 'm1' && p.phase === 'done'), JSON.stringify(t.events.map(([, p]) => p.phase)));
  s = await t.st({});
  assert.deepEqual([s.models[0].status, s.models[0].installed.version], ['installed', '2']);
});

test('a broken install and an unsupported kind', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1'), { ...rawEntry('fut', '1'), kind: 'future-kind', files: undefined, config: undefined }) });
  install(t, 'm1', '1');
  fs.rmSync(path.join(t.store.get('m1').dir, 'tokens.txt'));
  const s = await t.st({ refresh: true });
  const by = Object.fromEntries(s.models.map((m) => [m.id, m.status]));
  assert.deepEqual(by, { fut: 'unsupported', m1: 'broken' });
  assert.deepEqual(t.svc.resolve('m1', 'en'), { ok: false, code: 'model-missing' });
});

test('speed label follows the stored result and the app version', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  install(t, 'm1', '1');
  let s = await t.st({});
  assert.equal(s.models[0].speed.label, 'unknown');
  t.store.writeSpeed('m1', '1', { ratio: 0.3, language: 'en', appVersion: '1.1.0', checkedAt: 1 });
  s = await t.st({});
  assert.equal(s.models[0].speed.label, 'fits');
  assert.equal(s.models[0].speed.ratio, 0.3);
  t.store.writeSpeed('m1', '1', { ratio: 0.3, language: 'en', appVersion: '1.0.0', checkedAt: 1 });
  s = await t.st({});
  assert.equal(s.models[0].speed.label, 'unknown');
});

test('dev list file replaces the fetch', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-dev-'));
  const f = path.join(dir, 'list.json');
  fs.writeFileSync(f, JSON.stringify(listOf(rawEntry('dev1', '1'))));
  const t = setup({ paths: { devListFile: f } });
  const s = await t.st({ refresh: true });
  assert.equal(listCalls(t).length, 0);
  assert.equal(s.listStatus.source, 'dev');
  assert.deepEqual(s.models.map((m) => m.id), ['dev1']);
});

test('download refused while captions run', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  t.state.running = true;
  assert.deepEqual(await t.handlers['models-download'](null, { id: 'm1', language: 'en' }), { ok: false, code: 'running' });
  assert.deepEqual(await t.handlers['models-remove'](null, { id: 'm1' }), { ok: false, code: 'running' });
});

test('download validates its input and needs a usable entry', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  const d = (p) => t.handlers['models-download'](null, p);
  assert.equal((await d({ id: '../x', language: 'en' })).ok, false);
  assert.equal((await d({ id: 'm1', language: 'EN' })).ok, false);
  assert.equal((await d(null)).ok, false);
  assert.deepEqual(await d({ id: 'nope', language: 'en' }), { ok: false, code: 'unavailable' });
  assert.equal((await t.handlers['models-remove'](null, { id: 5 })).ok, false);
});

test('resolve refuses a model that does not cover the language', () => {
  const t = setup();
  install(t, 'm1', '1');
  assert.deepEqual(t.svc.resolve('m1', 'de'), { ok: false, code: 'language' });
  assert.deepEqual(t.svc.resolve('zzz', 'en'), { ok: false, code: 'model-unknown' });
  const r = t.svc.resolve('m1', 'fr');
  assert.equal(r.ok, true);
  assert.equal(r.model.language, 'fr');
});

test('progress events reach the control window, then the model is installed', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  const r = await t.handlers['models-download'](null, { id: 'm1', language: 'en' });
  assert.deepEqual(r, { ok: true });
  assert.equal(t.svc.busy(), 'download');
  assert.deepEqual(await t.handlers['models-download'](null, { id: 'm1', language: 'en' }), { ok: false, code: 'busy' });
  assert.deepEqual(await t.handlers['models-remove'](null, { id: 'm1' }), { ok: false, code: 'busy' });
  await until(() => t.events.some(([, p]) => p.phase === 'speed')); // the automatic speed check follows 'done'
  const phases = t.events.map(([ch, p]) => { assert.equal(ch, 'models-progress'); return p.phase; });
  assert.ok(phases.includes('download'));
  assert.ok(phases.includes('verify'));
  assert.deepEqual(phases.slice(-2), ['done', 'speed']);
  assert.ok(t.events.every(([, p]) => p.id === 'm1'));
  assert.equal(t.svc.busy(), null);
  const s = await t.st({});
  assert.equal(s.models[0].status, 'installed');
  assert.deepEqual(await t.handlers['models-remove'](null, { id: 'm1' }), { ok: true });
  assert.deepEqual(t.events[t.events.length - 1][1], { id: 'm1', phase: 'removed' });
  assert.equal(t.store.get('m1'), null);
});

test('a failed download reports an error event', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  t.state.noFiles = true;
  await t.handlers['models-download'](null, { id: 'm1', language: 'en' });
  await until(() => t.events.some(([, p]) => p.phase === 'error'));
  const err = t.events.find(([, p]) => p.phase === 'error')[1];
  assert.equal(err.id, 'm1');
  assert.equal(err.code, 'http');
  assert.equal(t.svc.busy(), null);
});

test('cancel stops a running download and reports cancelled', async () => {
  const t = setup({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  t.state.hang = true;
  await t.handlers['models-download'](null, { id: 'm1', language: 'en' });
  await until(() => t.calls.length > 1);
  assert.deepEqual(await t.handlers['models-cancel'](null), { ok: true });
  await until(() => t.events.some(([, p]) => p.phase === 'cancelled'));
  assert.ok(t.events.some(([, p]) => p.phase === 'cancelled' && p.id === 'm1'));
  assert.equal(t.svc.busy(), null);
});

// ---- speed check ----
const { EventEmitter } = require('events');

function fakeUtility(sp) {
  sp.forks = [];
  return {
    fork: (p, args, opts) => {
      const proc = new EventEmitter();
      proc.sent = [];
      proc.killed = false;
      proc.postMessage = (m) => {
        proc.sent.push(m);
        if (sp.reply === 'hang') return;
        setImmediate(() => {
          if (sp.reply === 'exit') proc.emit('exit', 1);
          else proc.emit('message', sp.reply || { type: 'speed-result', ratio: 0.31 });
        });
      };
      proc.kill = () => { proc.killed = true; };
      sp.forks.push({ path: p, args, opts, proc });
      return proc;
    },
  };
}

function setupSpeed(opts = {}) {
  const sp = {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-sp-'));
  const store = createModelStore({ root: path.join(dir, 'models') });
  const handlers = {};
  const events = [];
  const busyAt = [];
  const state = { running: false, list: opts.list || listOf() };
  const fetch = async (url) => {
    if (url === LIST_URL) return new Response(JSON.stringify(state.list), { status: 200 });
    const name = decodeURIComponent(url.split('/').pop());
    return FILE_BODIES[name] ? new Response(FILE_BODIES[name], { status: 200 }) : new Response('nope', { status: 404 });
  };
  const win = { isDestroyed: () => false, webContents: { send: (ch, p) => { events.push(p); busyAt.push(svc.busy()); } } };
  const timers = [];
  const svc = setupModels({
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } },
    fetch, fs, store, appVersion: '1.1.0', now: () => 5000,
    paths: { listCache: path.join(dir, 'c.json'), engineHost: 'host.js', speedClip: '/clip.wav' },
    utilityProcess: fakeUtility(sp),
    setTimeout: (fn, ms) => { const h = { fn, ms, cleared: false }; timers.push(h); return h; },
    clearTimeout: (h) => { if (h) h.cleared = true; },
    getControlWin: () => win, isCaptionsRunning: () => state.running,
  });
  return { dir, store, handlers, events, busyAt, state, sp, svc, timers, st: (o) => handlers['models-state'](null, o) };
}

test('speed check refused while captions run', async () => {
  const t = setupSpeed();
  install(t, 'm1', '1');
  t.state.running = true;
  assert.deepEqual(await t.handlers['models-speed'](null, { id: 'm1', language: 'en' }), { ok: false, code: 'running' });
  assert.equal(t.sp.forks.length, 0);
});

test('speed check stores the ratio and reports it', async () => {
  const t = setupSpeed();
  install(t, 'm1', '1');
  const r = await t.handlers['models-speed'](null, { id: 'm1', language: 'fr' });
  assert.deepEqual(r, { ok: true, ratio: 0.31 });
  const f = t.sp.forks[0];
  assert.equal(f.path, 'host.js');
  assert.equal(f.opts.serviceName, 'LiveText speed check');
  assert.equal(f.proc.sent[0].type, 'speed');
  assert.equal(f.proc.sent[0].clip, '/clip.wav');
  assert.equal(f.proc.sent[0].model.language, 'fr');
  assert.ok(f.proc.killed);
  assert.deepEqual(t.store.readSpeed()['m1@1'], { ratio: 0.31, language: 'fr', appVersion: '1.1.0', checkedAt: 5000 });
  assert.deepEqual(t.events[t.events.length - 1], { id: 'm1', phase: 'speed', ratio: 0.31 });
  assert.equal(t.svc.busy(), null);
  assert.equal((await t.st({})).models[0].speed.label, 'fits');
});

test('busy is speed while a check runs; the timeout fails it', async () => {
  const t = setupSpeed();
  install(t, 'm1', '1');
  t.sp.reply = 'hang';
  const p = t.handlers['models-speed'](null, { id: 'm1', language: 'en' });
  assert.equal(t.svc.busy(), 'speed');
  assert.deepEqual((await t.st({})).busy, { kind: 'speed', id: 'm1' });
  assert.deepEqual(await t.handlers['models-speed'](null, { id: 'm1', language: 'en' }), { ok: false, code: 'busy' });
  assert.deepEqual(await t.handlers['models-download'](null, { id: 'm1', language: 'en' }), { ok: false, code: 'busy' });
  assert.equal(t.timers[0].ms, 120000);
  t.timers[0].fn();
  assert.deepEqual(await p, { ok: false, code: 'speed-failed' });
  assert.ok(t.sp.forks[0].proc.killed);
  assert.equal(t.svc.busy(), null);
});

test('a failed check stores nothing and says so', async () => {
  for (const reply of [{ type: 'speed-error', message: 'x' }, 'exit']) {
    const t = setupSpeed();
    install(t, 'm1', '1');
    t.sp.reply = reply;
    assert.deepEqual(await t.handlers['models-speed'](null, { id: 'm1', language: 'en' }), { ok: false, code: 'speed-failed' });
    assert.deepEqual(t.store.readSpeed(), {});
    assert.deepEqual(t.events[t.events.length - 1], { id: 'm1', phase: 'speed', ratio: null, code: 'speed-failed' });
    assert.ok(t.sp.forks[0].proc.killed);
    assert.equal(t.svc.busy(), null);
  }
});

test('speed check passes resolve refusals through', async () => {
  const t = setupSpeed();
  install(t, 'm1', '1');
  assert.deepEqual(await t.handlers['models-speed'](null, { id: 'zzz', language: 'en' }), { ok: false, code: 'model-unknown' });
  assert.deepEqual(await t.handlers['models-speed'](null, { id: 'm1', language: 'de' }), { ok: false, code: 'language' });
  assert.equal((await t.handlers['models-speed'](null, null)).ok, false);
  assert.equal(t.sp.forks.length, 0);
});

test('a finished download triggers one speed check in that language', async () => {
  const t = setupSpeed({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  await t.handlers['models-download'](null, { id: 'm1', language: 'fr' });
  await until(() => t.events.some((p) => p.phase === 'speed'));
  assert.equal(t.sp.forks.length, 1);
  assert.equal(t.sp.forks[0].proc.sent[0].model.language, 'fr');
  const phases = t.events.map((p) => p.phase);
  assert.ok(phases.indexOf('done') < phases.indexOf('speed'));
  assert.equal(phases.filter((p) => p === 'speed').length, 1);
  assert.equal(t.busyAt[phases.indexOf('done')], 'speed'); // the check is already marked running when done arrives
  assert.equal(t.store.readSpeed()['m1@1'].language, 'fr');
  assert.equal(t.svc.busy(), null);
});

test('a result from another app version reads as unknown', async () => {
  const t = setupSpeed();
  install(t, 'm1', '1');
  await t.handlers['models-speed'](null, { id: 'm1', language: 'en' });
  assert.equal((await t.st({})).models[0].speed.label, 'fits');
  t.store.writeSpeed('m1', '1', { ...t.store.readSpeed()['m1@1'], appVersion: '1.0.0' });
  assert.equal((await t.st({})).models[0].speed.label, 'unknown');
});

test('download refuses a language the model does not cover', async () => {
  const t = setupSpeed({ list: listOf(rawEntry('m1', '1')) });
  await t.st({ refresh: true });
  assert.deepEqual(await t.handlers['models-download'](null, { id: 'm1', language: 'de' }), { ok: false, code: 'language' });
  assert.equal(t.svc.busy(), null);
});

test('remove is refused while a speed check of that model runs', async () => {
  const t = setupSpeed();
  install(t, 'm1', '1');
  t.sp.reply = 'hang';
  const p = t.handlers['models-speed'](null, { id: 'm1', language: 'en' });
  assert.deepEqual(await t.handlers['models-remove'](null, { id: 'm1' }), { ok: false, code: 'busy' });
  assert.ok(t.store.get('m1'));
  t.timers[0].fn();
  await p;
  assert.deepEqual(await t.handlers['models-remove'](null, { id: 'm1' }), { ok: true });
});
