'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createKeyStore } = require('../ai/key-store');

function fakeSafeStorage(over = {}) {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (s) => Buffer.from('enc:' + s),
    decryptString: (b) => b.toString().replace(/^enc:/, ''),
    ...over,
  };
}
const tmpDirs = [];
function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'keystore-'));
  tmpDirs.push(dir);
  return path.join(dir, 'sub', 'soniox-key.bin');
}
test.after(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }); });

test('set then get round-trips and file content is not the plain key', () => {
  const filePath = tmpFile();
  const ks = createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs });
  assert.deepStrictEqual(ks.set('SECRET123'), { persisted: true, staleFileRemoved: true });
  assert.strictEqual(ks.get(), 'SECRET123');
  assert.notStrictEqual(fs.readFileSync(filePath).toString(), 'SECRET123'); // fake cipher prefixes 'enc:'
  assert.strictEqual(fs.readFileSync(filePath).toString(), 'enc:SECRET123');
  // a fresh store reads it back from disk
  const ks2 = createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs });
  assert.strictEqual(ks2.get(), 'SECRET123');
  assert.deepStrictEqual(ks2.status(), { hasKey: true, persisted: true });
});

test('clear removes the file', () => {
  const filePath = tmpFile();
  const ks = createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs });
  ks.set('K');
  ks.clear();
  assert.ok(!fs.existsSync(filePath));
  assert.strictEqual(ks.get(), null);
  assert.deepStrictEqual(ks.status(), { hasKey: false, persisted: false });
});

test('basic_text backend → persisted false, nothing written, get still works this session', () => {
  const filePath = tmpFile();
  const ks = createKeyStore({
    safeStorage: fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' }), filePath, fs,
  });
  assert.deepStrictEqual(ks.set('K'), { persisted: false, staleFileRemoved: true });
  assert.ok(!fs.existsSync(filePath));
  assert.strictEqual(ks.get(), 'K');
  assert.deepStrictEqual(ks.status(), { hasKey: true, persisted: false });
});

test('encryption unavailable → persisted false', () => {
  const filePath = tmpFile();
  const ks = createKeyStore({
    safeStorage: fakeSafeStorage({ isEncryptionAvailable: () => false }), filePath, fs,
  });
  assert.deepStrictEqual(ks.set('K'), { persisted: false, staleFileRemoved: true });
  assert.ok(!fs.existsSync(filePath));
  assert.strictEqual(ks.get(), 'K');
});

test('corrupt key file is ignored', () => {
  const filePath = tmpFile();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, 'junk');
  const ks = createKeyStore({
    safeStorage: fakeSafeStorage({ decryptString: () => { throw new Error('bad'); } }), filePath, fs,
  });
  assert.strictEqual(ks.get(), null);
});

test('clear() when unlink throws EPERM → reports failure and the key stays gone this session', () => {
  const filePath = tmpFile();
  const ks = createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs });
  ks.set('K');
  const failFs = { ...fs, unlinkSync: () => { const e = new Error('locked'); e.code = 'EPERM'; throw e; } };
  const ks2 = createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs: failFs });
  assert.strictEqual(ks2.get(), 'K'); // loaded from disk
  assert.deepStrictEqual(ks2.clear(), { ok: false });
  assert.strictEqual(ks2.get(), null);
  assert.strictEqual(ks2.status().hasKey, false);
  assert.ok(fs.existsSync(filePath)); // file really survived
});

test('clear() with no file reports ok', () => {
  const ks = createKeyStore({ safeStorage: fakeSafeStorage(), filePath: tmpFile(), fs });
  assert.deepStrictEqual(ks.clear(), { ok: true });
});

test('basic_text backend removes a key file left from an earlier encrypted session', () => {
  const filePath = tmpFile();
  createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs }).set('OLD');
  assert.ok(fs.existsSync(filePath));
  const ks = createKeyStore({
    safeStorage: fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' }), filePath, fs,
  });
  assert.deepStrictEqual(ks.set('NEW'), { persisted: false, staleFileRemoved: true });
  assert.ok(!fs.existsSync(filePath));
});

test('set() on the non-persist path with unlink EPERM reports the stale file and never reloads it', () => {
  const filePath = tmpFile();
  createKeyStore({ safeStorage: fakeSafeStorage(), filePath, fs }).set('OLD');
  const failFs = { ...fs, unlinkSync: () => { const e = new Error('locked'); e.code = 'EPERM'; throw e; } };
  const basic = fakeSafeStorage({ getSelectedStorageBackend: () => 'basic_text' });
  const ks = createKeyStore({ safeStorage: basic, filePath, fs: failFs });
  assert.deepStrictEqual(ks.set('NEW'), { persisted: false, staleFileRemoved: false });
  assert.strictEqual(ks.get(), 'NEW');
  assert.ok(fs.existsSync(filePath));
  ks.clear(); // in-memory key gone; the old file must not come back
  assert.strictEqual(ks.get(), null);
});
