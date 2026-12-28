'use strict';
// Local store for downloaded offline models.
// Layout: <root>/<id>/<version>/ (complete, has manifest.json), <root>/<id>/<version>.partial/ (in progress),
// <root>/speed.json (per-computer speed results).
const nodeFs = require('fs');
const path = require('path');

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION_RE = /^[A-Za-z0-9._-]{1,32}$/;
const PARTIAL = '.partial';

function modelsRoot({ platform, env = {}, homedir }) {
  if (platform === 'win32') {
    const p = path.win32;
    return p.join(env.LOCALAPPDATA || p.join(homedir, 'AppData', 'Local'), 'LiveText', 'models');
  }
  const p = path.posix;
  if (platform === 'darwin') return p.join(homedir, 'Library', 'Application Support', 'LiveText', 'models');
  return p.join(env.XDG_DATA_HOME || p.join(homedir, '.local', 'share'), 'LiveText', 'models');
}

function safeId(id) { return typeof id === 'string' && ID_RE.test(id) && !id.includes('..'); }
function safeVersion(v) { return typeof v === 'string' && VERSION_RE.test(v) && v !== '.' && v !== '..'; }
function assertSafe(id, version) {
  if (!safeId(id)) throw new Error('Unsafe model id');
  if (version !== undefined && !safeVersion(version)) throw new Error('Unsafe model version');
}

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch (_) { /* ignore */ }
}

const MANIFEST_FIELDS = ['kind', 'supported', 'tier', 'languages', 'config', 'textCase', 'punctuation',
  'source', 'licence', 'downloadMB', 'memoryMB', 'score', 'realShowTested'];

// Keep exactly the Manifest fields: no URLs, no withdrawn flags, installedAt stamped here.
function toManifest(entry, id, version) {
  const e = entry && typeof entry === 'object' ? entry : {};
  const out = { id, version };
  for (const k of MANIFEST_FIELDS) if (e[k] !== undefined) out[k] = e[k];
  out.files = (Array.isArray(e.files) ? e.files : []).map((f) => ({ name: f.name, size: f.size, sha256: f.sha256 }));
  out.installedAt = Date.now();
  return out;
}

function createModelStore({ root, fs = nodeFs }) {
  const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
  const idDir = (id) => path.join(root, id);
  const versionDir = (id, v) => path.join(root, id, v);
  const isDir = (p) => { try { return fs.statSync(p).isDirectory(); } catch (_) { return false; } };

  const UNREADABLE = Symbol('unreadable');

  // Returns a manifest, null (absent, bad JSON or mismatch: counts as manifest-less),
  // or UNREADABLE (transient read error such as EBUSY: leave the folder alone).
  function readManifest(id, version) {
    let text;
    try {
      text = fs.readFileSync(path.join(versionDir(id, version), 'manifest.json'), 'utf8');
    } catch (e) {
      return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? null : UNREADABLE;
    }
    try {
      const m = JSON.parse(text);
      if (!m || typeof m !== 'object') return null;
      if (m.id !== id || m.version !== version) return null; // never trust a manifest that disagrees with its folder
      if (!Array.isArray(m.files) || !m.config || typeof m.config !== 'object') return null;
      return { ...m, installedAt: Number.isFinite(m.installedAt) ? m.installedAt : 0 };
    } catch (_) { return null; }
  }

  function readDir(p) {
    try { return fs.readdirSync(p, { withFileTypes: true }); } catch (_) { return []; }
  }

  // Valid model folders under <root>/<id>: [{ version, manifest }], plus the rest as invalid names.
  function scanId(id) {
    const complete = [];
    const rubbish = [];
    for (const e of readDir(idDir(id))) {
      if (e.name.endsWith(PARTIAL)) { rubbish.push(e.name); continue; }
      if (!e.isDirectory()) continue;
      if (!safeVersion(e.name)) continue;
      const manifest = readManifest(id, e.name);
      if (manifest === UNREADABLE) continue;
      if (manifest) complete.push({ version: e.name, manifest });
      else rubbish.push(e.name);
    }
    // Newest first; versions stamped in the same millisecond (a fast Mac) go by version, highest first,
    // not by the order the file system happens to list the folders.
    complete.sort((a, b) => (b.manifest.installedAt - a.manifest.installedAt)
      || b.version.localeCompare(a.version, 'en', { numeric: true }));
    return { complete, rubbish };
  }

  function ids() {
    return readDir(root).filter((e) => e.isDirectory() && safeId(e.name)).map((e) => e.name);
  }

  function entryFor(id) {
    const { complete } = scanId(id);
    if (!complete.length) return null;
    return { ...complete[0].manifest, dir: versionDir(id, complete[0].version) };
  }

  function cleanup() {
    for (const id of ids()) {
      try {
        const { complete, rubbish } = scanId(id);
        for (const name of rubbish) rm(path.join(idDir(id), name));
        for (const c of complete.slice(1)) rm(versionDir(id, c.version));
      } catch (_) { /* skip damaged entry */ }
    }
  }

  function installed() {
    const out = [];
    for (const id of ids()) {
      const e = entryFor(id);
      if (e) out.push(e);
    }
    return out;
  }

  function get(id) {
    if (!safeId(id)) return null;
    return entryFor(id);
  }

  function check(id) {
    const model = get(id);
    if (!model) return { ok: false, reason: 'missing' };
    for (const f of model.files) {
      try {
        const name = f && f.name;
        if (typeof name !== 'string' || !name || name !== path.basename(name) || name === '..') return { ok: false, reason: 'broken' };
        if (fs.statSync(path.join(model.dir, name)).size !== f.size) return { ok: false, reason: 'broken' };
      } catch (_) { return { ok: false, reason: 'broken' }; }
    }
    return { ok: true, model };
  }

  function freshPartial(id, version) {
    assertSafe(id, version);
    const dir = versionDir(id, version + PARTIAL);
    rm(dir);
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  function renameWithRetry(from, to) {
    let err;
    for (let i = 0; i < 5; i++) {
      try { fs.renameSync(from, to); return; } catch (e) {
        err = e;
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
        sleepSync(100);
      }
    }
    throw err;
  }

  function finalize(id, version, manifest) {
    assertSafe(id, version);
    const body = toManifest(manifest, id, version);
    if (!body.files.length || !body.config || typeof body.config !== 'object') throw new Error('Invalid manifest');
    const partial = versionDir(id, version + PARTIAL);
    const final = versionDir(id, version);
    if (!isDir(partial)) throw new Error('No partial download to finalize');
    rm(final);
    renameWithRetry(partial, final);
    const tmpFile = path.join(final, 'manifest.json.tmp');
    fs.writeFileSync(tmpFile, JSON.stringify(body, null, 2));
    fs.renameSync(tmpFile, path.join(final, 'manifest.json'));
    const back = readManifest(id, version);
    if (!back || back === UNREADABLE) throw new Error('Manifest did not read back after install');
    for (const e of readDir(idDir(id))) {
      if (e.name === version || e.name.endsWith(PARTIAL)) continue;
      try { rm(path.join(idDir(id), e.name)); } catch (_) { /* cleanup() finishes it at next start */ }
    }
  }

  function remove(id) {
    assertSafe(id);
    rm(idDir(id));
  }

  const speedFile = () => path.join(root, 'speed.json');

  function readSpeed() {
    try {
      const j = JSON.parse(fs.readFileSync(speedFile(), 'utf8'));
      return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
    } catch (_) { return {}; }
  }

  function writeSpeed(id, version, result) {
    assertSafe(id, version);
    const all = readSpeed();
    all[`${id}@${version}`] = result;
    fs.mkdirSync(root, { recursive: true });
    const tmpFile = speedFile() + '.tmp';
    fs.writeFileSync(tmpFile, JSON.stringify(all, null, 2));
    fs.renameSync(tmpFile, speedFile());
  }

  return { root, cleanup, installed, get, check, freshPartial, finalize, remove, readSpeed, writeSpeed };
}

function toOfflineModel(m, language) {
  const v = m.languages ? m.languages[language] : undefined;
  return {
    id: m.id, version: m.version, dir: m.dir, kind: m.kind, config: m.config,
    textCase: m.textCase, language, languageValue: v ?? null,
  };
}

module.exports = { modelsRoot, createModelStore, toOfflineModel };
