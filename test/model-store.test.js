'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { modelsRoot, createModelStore, toOfflineModel } = require('../ai/model-store');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'lt-store-')); }
function manifest(id, version, extra = {}) {
  return {
    id, version, kind: 'transducer', supported: true, tier: 'light',
    languages: { es: 'es-US', he: null },
    files: [{ name: 'a.bin', size: 3, sha256: 'a'.repeat(64) }, { name: 'tokens.txt', size: 2, sha256: 'b'.repeat(64) }],
    config: { featureDim: 80, encoder: 'a.bin', decoder: 'a.bin', joiner: 'a.bin', tokens: 'tokens.txt', endpoint: { rule1: 2.4, rule2: 1, rule3: 10 } },
    textCase: 'as-is', installedAt: Date.now(), ...extra,
  };
}
function install(store, id, version, extra) {
  const dir = store.freshPartial(id, version);
  fs.writeFileSync(path.join(dir, 'a.bin'), 'abc');
  fs.writeFileSync(path.join(dir, 'tokens.txt'), 'xy');
  store.finalize(id, version, manifest(id, version, extra));
}
function withStore(fn) {
  const root = tmp();
  try { fn(createModelStore({ root }), root); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

test('models root per platform', () => {
  assert.strictEqual(modelsRoot({ platform: 'win32', env: { LOCALAPPDATA: 'C:\\U\\AppData\\Local' }, homedir: 'C:\\U' }), 'C:\\U\\AppData\\Local\\LiveText\\models');
  assert.strictEqual(modelsRoot({ platform: 'win32', env: {}, homedir: 'C:\\U' }), 'C:\\U\\AppData\\Local\\LiveText\\models');
  assert.strictEqual(modelsRoot({ platform: 'linux', env: {}, homedir: '/home/u' }), '/home/u/.local/share/LiveText/models');
  assert.strictEqual(modelsRoot({ platform: 'linux', env: { XDG_DATA_HOME: '/x' }, homedir: '/home/u' }), '/x/LiveText/models');
  assert.strictEqual(modelsRoot({ platform: 'darwin', env: {}, homedir: '/Users/u' }), '/Users/u/Library/Application Support/LiveText/models');
  assert.strictEqual(modelsRoot({ platform: 'darwin', env: { XDG_DATA_HOME: '/x' }, homedir: '/Users/u' }), '/Users/u/Library/Application Support/LiveText/models');
});

test('finalize installs and replaces the old version', () => withStore((store, root) => {
  install(store, 'm', '1', { installedAt: 1 });
  install(store, 'm', '2', { installedAt: 2 });
  const list = store.installed();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].version, '2');
  assert.strictEqual(list[0].dir, path.join(root, 'm', '2'));
  assert.ok(!fs.existsSync(path.join(root, 'm', '1')));
  assert.strictEqual(store.get('m').version, '2');
  assert.strictEqual(store.get('nope'), null);
  assert.ok(!fs.existsSync(path.join(root, 'm', '2', 'manifest.json.tmp')));
}));

test('cleanup removes partial and manifest-less folders', () => withStore((store, root) => {
  fs.mkdirSync(path.join(root, 'a', '1.partial'), { recursive: true });
  fs.mkdirSync(path.join(root, 'b', '1'), { recursive: true });
  install(store, 'c', '1');
  fs.writeFileSync(path.join(root, 'stray.txt'), 'x');
  store.writeSpeed('c', '1', { ratio: 0.3, language: 'es', appVersion: '1.1.0', checkedAt: 5 });
  fs.mkdirSync(path.join(root, 'd', '1'), { recursive: true });
  fs.writeFileSync(path.join(root, 'd', '1', 'manifest.json'), '{not json');
  fs.writeFileSync(path.join(root, 'e'), 'a file where a folder is expected');
  fs.mkdirSync(path.join(root, 'f'), { recursive: true });
  fs.writeFileSync(path.join(root, 'f', '1'), 'a file where a version folder is expected');
  store.cleanup();
  assert.ok(!fs.existsSync(path.join(root, 'a', '1.partial')));
  assert.ok(!fs.existsSync(path.join(root, 'b', '1')));
  assert.ok(!fs.existsSync(path.join(root, 'd', '1')));
  assert.ok(fs.existsSync(path.join(root, 'c', '1', 'manifest.json')));
  assert.ok(fs.existsSync(path.join(root, 'speed.json')));
  assert.ok(fs.existsSync(path.join(root, 'stray.txt')));
  assert.deepStrictEqual(store.installed().map((m) => m.id), ['c']);
}));

test('cleanup keeps only the newest of several complete versions', () => withStore((store, root) => {
  for (const [v, t] of [['1', 10], ['2', 30], ['3', 20]]) {
    const dir = path.join(root, 'm', v);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest('m', v, { installedAt: t })));
  }
  store.cleanup();
  assert.deepStrictEqual(fs.readdirSync(path.join(root, 'm')), ['2']);
}));

test('manifest that disagrees with its folder is not trusted', () => withStore((store, root) => {
  const dir = path.join(root, 'x', '1');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest('other', '1')));
  assert.deepStrictEqual(store.installed(), []);
  assert.strictEqual(store.get('x'), null);
  store.cleanup();
  assert.ok(!fs.existsSync(dir));
}));

test('check reports missing, ok and a truncated file as broken', () => withStore((store, root) => {
  assert.deepStrictEqual(store.check('m'), { ok: false, reason: 'missing' });
  install(store, 'm', '1');
  const r = store.check('m');
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.model.id, 'm');
  fs.writeFileSync(path.join(root, 'm', '1', 'a.bin'), '');
  assert.deepStrictEqual(store.check('m'), { ok: false, reason: 'broken' });
  fs.rmSync(path.join(root, 'm', '1', 'a.bin'));
  assert.deepStrictEqual(store.check('m'), { ok: false, reason: 'broken' });
}));

test('remove deletes the model', () => withStore((store, root) => {
  install(store, 'm', '1');
  store.remove('m');
  assert.ok(!fs.existsSync(path.join(root, 'm')));
  assert.strictEqual(store.get('m'), null);
  store.remove('m'); // no throw when absent
}));

test('speed results round-trip', () => withStore((store, root) => {
  assert.deepStrictEqual(store.readSpeed(), {});
  const r = { ratio: 0.31, language: 'es', appVersion: '1.1.0', checkedAt: 99 };
  store.writeSpeed('m', '1', r);
  store.writeSpeed('n', '2', { ...r, ratio: 0.9 });
  assert.deepStrictEqual(store.readSpeed()['m@1'], r);
  assert.strictEqual(store.readSpeed()['n@2'].ratio, 0.9);
  fs.writeFileSync(path.join(root, 'speed.json'), 'garbage');
  assert.deepStrictEqual(store.readSpeed(), {});
}));

test('unsafe ids and versions are rejected', () => withStore((store) => {
  for (const bad of ['..', 'a/b', 'a\\b', '../x', '']) {
    assert.throws(() => store.freshPartial(bad, '1'));
    assert.throws(() => store.freshPartial('m', bad));
    assert.throws(() => store.remove(bad));
    assert.strictEqual(store.get(bad), null);
  }
}));

test('toOfflineModel picks the language value', () => {
  const m = { ...manifest('m', '1'), dir: '/d' };
  const o = toOfflineModel(m, 'es');
  assert.deepStrictEqual(o, { id: 'm', version: '1', dir: '/d', kind: 'transducer', config: m.config, textCase: 'as-is', language: 'es', languageValue: 'es-US' });
  assert.strictEqual(toOfflineModel(m, 'he').languageValue, null);
  assert.strictEqual(toOfflineModel(m, 'zz').languageValue, null);
});

test('cleanup keeps a folder whose manifest is transiently unreadable', () => {
  const root = tmp();
  try {
    const good = createModelStore({ root });
    install(good, 'm', '1');
    const busy = Object.assign({}, fs, {
      readFileSync(p, ...a) {
        if (String(p).endsWith('manifest.json')) { const e = new Error('busy'); e.code = 'EBUSY'; throw e; }
        return fs.readFileSync(p, ...a);
      },
    });
    const store = createModelStore({ root, fs: busy });
    store.cleanup();
    assert.ok(fs.existsSync(path.join(root, 'm', '1', 'manifest.json')));
    assert.ok(fs.existsSync(path.join(root, 'm', '1', 'a.bin')));
    assert.strictEqual(store.get('m'), null);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('finalize with an invalid manifest throws and keeps the old version', () => withStore((store, root) => {
  install(store, 'm', '1');
  const dir = store.freshPartial('m', '2');
  fs.writeFileSync(path.join(dir, 'a.bin'), 'abc');
  const bad = manifest('m', '2');
  delete bad.files;
  assert.throws(() => store.finalize('m', '2', bad));
  assert.strictEqual(store.get('m').version, '1');
  assert.ok(fs.existsSync(path.join(root, 'm', '1', 'a.bin')));
}));

// Two complete versions stamped in the same millisecond (a fast Mac installs both in one): the higher
// version wins, whatever order the file system lists the folders in.
test('versions installed in the same millisecond: the higher version wins', () => withStore((store, root) => {
  for (const v of ['1', '2', '10']) {                 // listed "1", "10", "2" (Windows) or any order (macOS)
    const dir = path.join(root, 'm', v);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'a.bin'), 'abc');
    fs.writeFileSync(path.join(dir, 'tokens.txt'), 'xy');
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest('m', v, { installedAt: 1000 })));
  }
  assert.strictEqual(store.get('m').version, '10');
}));

test('finalize succeeds even when deleting the old version fails', () => {
  const root = tmp();
  try {
    createModelStore({ root });
    const locked = Object.assign({}, fs, {
      rmSync(p, ...a) {
        if (path.resolve(String(p)) === path.join(root, 'm', '1') && fs.existsSync(p)) { const e = new Error('locked'); e.code = 'EPERM'; throw e; }
        return fs.rmSync(p, ...a);
      },
    });
    const store = createModelStore({ root, fs: locked });
    install(store, 'm', '1');
    install(store, 'm', '2');
    assert.ok(fs.existsSync(path.join(root, 'm', '1')));
    assert.strictEqual(store.installed().length, 1);
    assert.strictEqual(store.installed()[0].version, '2');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('finalize writes only Manifest fields and stamps installedAt', () => withStore((store, root) => {
  const entry = manifest('m', '1', {
    installedAt: 5, withdrawn: true, withdrawnNote: 'bad', extra: 'x',
    files: [{ name: 'a.bin', url: 'https://huggingface.co/x', size: 3, sha256: 'a'.repeat(64) }, { name: 'tokens.txt', url: 'https://u', size: 2, sha256: 'b'.repeat(64) }],
  });
  const dir = store.freshPartial('m', '1');
  fs.writeFileSync(path.join(dir, 'a.bin'), 'abc');
  fs.writeFileSync(path.join(dir, 'tokens.txt'), 'xy');
  const before = Date.now();
  store.finalize('m', '1', entry);
  const raw = fs.readFileSync(path.join(root, 'm', '1', 'manifest.json'), 'utf8');
  const m = JSON.parse(raw);
  assert.ok(!/url|withdrawn|extra/.test(raw));
  assert.deepStrictEqual(m.files[0], { name: 'a.bin', size: 3, sha256: 'a'.repeat(64) });
  assert.ok(m.installedAt >= before);
}));
