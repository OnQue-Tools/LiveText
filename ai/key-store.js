'use strict';
// Soniox API key storage. Persisted only when the OS gives real encryption;
// otherwise the key lives in memory for this session. Never logs the key.
const path = require('path');

function createKeyStore({ safeStorage, filePath, fs }) {
  let memKey = null;
  let persisted = false;
  let cleared = false; // set by clear(): never reload from disk this session

  function canPersist() {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      const backend = safeStorage.getSelectedStorageBackend && safeStorage.getSelectedStorageBackend();
      return backend !== 'basic_text';
    } catch (_) { return false; }
  }

  // true when the file is gone (or never existed); only ENOENT is ignored.
  function removeFile() {
    try { fs.unlinkSync(filePath); return true; } catch (err) { return !!err && err.code === 'ENOENT'; }
  }

  function load() {
    if (memKey || cleared || !canPersist()) return;
    try {
      const buf = fs.readFileSync(filePath);
      const key = safeStorage.decryptString(buf);
      if (key) { memKey = key; persisted = true; }
    } catch (_) { /* no file or undecryptable */ }
  }

  return {
    status() {
      load();
      return { hasKey: !!memKey, persisted: !!memKey && persisted };
    },
    get() { load(); return memKey; },
    set(key) {
      memKey = key;
      cleared = false;
      persisted = false;
      let staleFileRemoved = true;
      if (canPersist()) {
        try {
          fs.mkdirSync(path.dirname(filePath), { recursive: true });
          fs.writeFileSync(filePath, safeStorage.encryptString(key));
          persisted = true;
        } catch (_) { staleFileRemoved = removeFile(); }
      } else {
        staleFileRemoved = removeFile();
      }
      // An older key file we could not delete must never be reloaded this session.
      if (!staleFileRemoved) cleared = true;
      return { persisted, staleFileRemoved };
    },
    clear() {
      memKey = null;
      persisted = false;
      cleared = true;
      return { ok: removeFile() };
    },
  };
}

module.exports = { createKeyStore };
