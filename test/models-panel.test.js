'use strict';
// ai/models-panel.js on a fake DOM with fake timers and a fake electronAPI.models.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScripts, settle, findAll, hasClass, pairText } = require('./fake-dom');
const { LANGUAGES } = require('../ai/languages.js');

const clone = (x) => JSON.parse(JSON.stringify(x));

function view(id, status, o = {}) {
  return {
    id, status, entry: { id, version: '1', supported: true }, installed: status === 'available' ? null : { id, version: '1' },
    withdrawnNote: '',
    facts: {
      tier: o.tier || 'light', languages: o.languages || { he: null },
      source: { name: 'Src ' + id, url: 'https://example.org/' + id },
      licence: { name: 'MIT', url: 'https://example.org/mit', file: 'LICENCE.txt' },
      downloadMB: 72, memoryMB: 450, score: { he: { test: 'FLEURS', value: 17 } }, realShowTested: {}, punctuation: true,
    },
    speed: { label: o.speed || 'fits', ratio: null, language: null },
  };
}
const stateOf = (models, extra = {}) => ({
  running: false, listStatus: { source: 'dev', error: null, fetchedAt: null }, languages: LANGUAGES, models, busy: null, ...extra,
});

// The panel with a fake models API. api.current is what models.state() answers.
function setup(initial) {
  const calls = [];
  const api = {
    current: initial,
    stateAnswer: null, // optional (opts) => promise, to hold an answer back
    progress: null,
    calls,
  };
  const models = {
    state: (opts) => { calls.push(['state', opts]); return api.stateAnswer ? api.stateAnswer(opts) : Promise.resolve(clone(api.current)); },
    download: (id, language) => { calls.push(['download', id, language]); return Promise.resolve({ ok: true }); },
    checkSpeed: (id, language) => { calls.push(['checkSpeed', id, language]); return new Promise(() => {}); },
    cancel: () => { calls.push(['cancel']); return Promise.resolve({ ok: true }); },
    remove: (id) => { calls.push(['remove', id]); return Promise.resolve({ ok: true }); },
    onProgress: (cb) => { api.progress = cb; },
  };
  const env = loadScripts(['ai/languages.js', 'ai/model-rows.js', 'ai/models-panel.js'], {
    ids: ['models-modal', 'models-body', 'models-notice', 'models-close'],
    globals: { electronAPI: { models, openExternal: () => {} } },
  });
  const body = env.document.getElementById('models-body');
  const notice = env.document.getElementById('models-notice');
  const row = (code, id) => findAll(body, (e) => hasClass(e, 'models-section') && e.dataset.code === code)
    .flatMap((s) => findAll(s, (e) => hasClass(e, 'models-row') && e.dataset.id === id))[0];
  const button = (code, id, action) => findAll(row(code, id), (e) => e.tagName === 'BUTTON' && e.dataset.action === action)[0];
  const progressText = (code, id) => pairText(findAll(row(code, id), (e) => hasClass(e, 'models-progress'))[0])[1];
  const count = (kind) => calls.filter((c) => c[0] === kind);
  async function open(code) { env.ctx.LtModelsPanel.open(code); await settle(); }
  async function poll() { env.clock.tick(2000); await settle(); }
  async function progress(p) { api.progress(p); await settle(); env.clock.frame(); await settle(); }
  return { env, api, body, notice, row, button, progressText, count, open, poll, progress };
}

const MB72 = 72000000;

test('download progress updates the row in place and keeps its Cancel button', async () => {
  const p = setup(stateOf([view('he1', 'available')], { busy: { kind: 'download', id: 'he1', doneBytes: 0, totalBytes: MB72 } }));
  await p.open('he');
  const cancel = p.button('he', 'he1', 'cancel');
  assert.ok(cancel, 'a Cancel button while downloading');
  for (const pct of [10, 25, 50]) {
    await p.progress({ id: 'he1', phase: 'download', doneBytes: MB72 * pct / 100, totalBytes: MB72 });
    assert.ok(p.body.contains(cancel), `Cancel replaced at ${pct}%`);
    assert.match(p.progressText('he', 'he1'), new RegExp(`Downloading… ${pct}% \\(${Math.round(72 * pct / 100)} of 72 MB\\)`));
  }
  await p.progress({ id: 'he1', phase: 'download', doneBytes: MB72, totalBytes: MB72 });
  assert.equal(p.progressText('he', 'he1'), 'Checking files…');
  assert.ok(p.body.contains(cancel));
  cancel.click();
  await settle();
  assert.equal(p.count('cancel').length, 1);
});

test('the 2 s poll leaves an unchanged panel alone, and moves the progress line in place', async () => {
  const p = setup(stateOf([view('he1', 'installed'), view('nv', 'available', { languages: { he: null, en: null } })]));
  await p.open('he');
  const check = p.button('he', 'he1', 'check');
  await p.poll();
  await p.poll();
  assert.ok(p.body.contains(check), 'the poll rebuilt an unchanged panel');

  p.api.current = stateOf(p.api.current.models, { busy: { kind: 'download', id: 'nv', doneBytes: 0, totalBytes: MB72 } });
  await p.poll();
  const cancel = p.button('he', 'nv', 'cancel');
  assert.ok(cancel, 'the poll shows a download that started elsewhere');
  p.api.current.busy.doneBytes = MB72 / 2;
  await p.poll();
  assert.ok(p.body.contains(cancel), 'a new byte count rebuilt the row');
  assert.match(p.progressText('he', 'nv'), /Downloading… 50%/);
  assert.match(p.progressText('en', 'nv'), /Downloading… 50%/, 'the same model under another language follows too');
});

test('a status change still rebuilds the row', async () => {
  const p = setup(stateOf([view('he1', 'available')]));
  await p.open('he');
  assert.ok(p.button('he', 'he1', 'download'));
  p.api.current = stateOf([view('he1', 'installed')]);
  await p.poll();
  assert.equal(p.button('he', 'he1', 'download'), undefined);
  assert.ok(p.button('he', 'he1', 'check'));
  assert.ok(p.button('he', 'he1', 'remove'));
});

test('Remove asks for a second click on the same button', async () => {
  const p = setup(stateOf([view('he1', 'installed')]));
  await p.open('he');
  const rm = p.button('he', 'he1', 'remove');
  assert.deepEqual(pairText(rm), ['הסרה', 'Remove']);
  rm.click();
  await settle();
  assert.equal(p.count('remove').length, 0, 'one click must not remove');
  assert.deepEqual(pairText(rm), ['לחצו שוב להסרה', 'Click again to remove']);
  assert.ok(p.body.contains(rm));
  rm.click();
  await settle();
  assert.deepEqual(p.count('remove'), [['remove', 'he1']]);
});

test('an armed Remove reverts after 5 s', async () => {
  const p = setup(stateOf([view('he1', 'installed')]));
  await p.open('he');
  const rm = p.button('he', 'he1', 'remove');
  rm.click();
  p.env.clock.tick(4999);
  assert.deepEqual(pairText(rm), ['לחצו שוב להסרה', 'Click again to remove']);
  p.env.clock.tick(1);
  assert.deepEqual(pairText(rm), ['הסרה', 'Remove']);
  rm.click();
  await settle();
  assert.equal(p.count('remove').length, 0, 'after the revert one click arms again');
  assert.deepEqual(pairText(rm), ['לחצו שוב להסרה', 'Click again to remove']);
});

test('any other action disarms Remove', async () => {
  const p = setup(stateOf([view('he1', 'installed'), view('he2', 'installed')]));
  await p.open('he');
  const rm1 = p.button('he', 'he1', 'remove');
  const rm2 = p.button('he', 'he2', 'remove');
  rm1.click();
  rm2.click(); // another row's Remove: arms that one instead
  assert.deepEqual(pairText(rm1), ['הסרה', 'Remove']);
  assert.deepEqual(pairText(rm2), ['לחצו שוב להסרה', 'Click again to remove']);
  p.button('he', 'he1', 'check').click();
  await settle();
  assert.deepEqual(pairText(rm2), ['הסרה', 'Remove']);
  assert.equal(p.count('remove').length, 0);
});

test('an armed Remove survives download progress and the poll', async () => {
  const s = stateOf([view('he1', 'installed'), view('nv', 'available', { languages: { he: null, en: null } })],
    { busy: { kind: 'download', id: 'nv', doneBytes: 0, totalBytes: MB72 } });
  const p = setup(s);
  await p.open('he');
  const rm = p.button('he', 'he1', 'remove');
  rm.click();
  await p.progress({ id: 'nv', phase: 'download', doneBytes: MB72 / 4, totalBytes: MB72 });
  p.api.current.busy.doneBytes = MB72 / 2;
  await p.poll();
  assert.ok(p.body.contains(rm));
  assert.deepEqual(pairText(rm), ['לחצו שוב להסרה', 'Click again to remove']);
  rm.click();
  await settle();
  assert.deepEqual(p.count('remove'), [['remove', 'he1']]);
});

test('a rebuild of the row for another reason disarms Remove', async () => {
  const p = setup(stateOf([view('he1', 'installed')]));
  await p.open('he');
  p.button('he', 'he1', 'remove').click();
  p.api.current = stateOf([view('he1', 'installed', { speed: 'tight' })]);
  await p.poll();
  const rm = p.button('he', 'he1', 'remove');
  assert.deepEqual(pairText(rm), ['הסרה', 'Remove']);
  rm.click();
  await settle();
  assert.equal(p.count('remove').length, 0);
});

test('auto speed checks start from the poll when the first list fetch is slow', async () => {
  const p = setup(stateOf([view('he1', 'installed', { speed: 'unknown' })]));
  let release = null;
  p.api.stateAnswer = (opts) => (opts && opts.refresh
    ? new Promise((r) => { release = () => r(clone(p.api.current)); }) // venue Wi-Fi: the list fetch hangs
    : Promise.resolve(clone(p.api.current)));
  await p.open('he');
  assert.equal(p.count('checkSpeed').length, 0);
  await p.poll();
  assert.deepEqual(p.count('checkSpeed'), [['checkSpeed', 'he1', 'he']]);
  release();
  await settle();
  assert.equal(p.count('checkSpeed').length, 1, 'no second check when the slow answer lands');
});

test('a newer list schema says LiveText needs updating; a bad list keeps the reach error', async () => {
  const p = setup(stateOf([view('he1', 'installed')], { listStatus: { source: 'cache', error: 'newer-schema', fetchedAt: 1 } }));
  await p.open('he');
  assert.deepEqual(pairText(p.notice), ['דורש גרסה חדשה יותר של LiveText', 'Needs a newer LiveText']);
  p.api.current = stateOf([view('he1', 'installed')], { listStatus: { source: 'cache', error: 'malformed', fetchedAt: 1 } });
  await p.poll();
  assert.deepEqual(pairText(p.notice), ['לא ניתן להתחבר ל-OnQue כדי להציג שפות נוספות', "Couldn't reach OnQue to list more languages"]);
});
