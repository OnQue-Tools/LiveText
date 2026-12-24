'use strict';
// Validation of the online model list. The list is untrusted JSON from the web: it is data only,
// never code. parseModelList never throws; a bad entry is skipped with a reason, a bad list gives
// ok:false. CommonJS, main process.

const LIST_SCHEMA = 1;

const MAX_MODELS = 500;
const MAX_LANGUAGES = 500;
const MAX_FILES = 64;
const MAX_STR = 300;

const ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const VERSION_RE = /^[A-Za-z0-9._-]{1,32}$/;
const CODE_RE = /^[a-z]{2,3}$/;
const LOCALE_RE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/;
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA_RE = /^[0-9a-f]{64}$/;
const MODEL_TYPE_RE = /^[a-z0-9_]{1,32}$/;
const HF_URL_RE = /^https:\/\/huggingface\.co\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/resolve\/[0-9a-f]{40}\/[A-Za-z0-9_.+\/-]+$/;
const ONQUE_URL_RE = /^https:\/\/onque\.io\/downloads\/[A-Za-z0-9_.-]+$/;

const ENDPOINT_DEFAULT = { rule1: 2.4, rule2: 1.0, rule3: 10 };

class Skip extends Error {}
const fail = (reason) => { throw new Skip(reason); };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v, max = MAX_STR) => typeof v === 'string' && v.length <= max;

// Only Hugging Face files pinned to a 40-hex commit, or files under onque.io/downloads.
function isAllowedFileUrl(url) {
  if (typeof url !== 'string' || url.length > 2048) return false;
  if (url.slice(8).split('/').some((seg) => seg === '' || seg === '..' || seg === '.')) return false;
  return HF_URL_RE.test(url) || ONQUE_URL_RE.test(url);
}

function httpsUrl(v) {
  return typeof v === 'string' && v.length <= 2048 && v.startsWith('https://');
}

function checkLanguages(v, kind) {
  if (!isObj(v)) fail('languages must be an object');
  const codes = Object.keys(v);
  if (codes.length === 0 || codes.length > 200) fail('languages must be non-empty');
  const out = {};
  for (const code of codes) {
    if (!CODE_RE.test(code)) fail('languages has a bad code');
    const val = v[code];
    if (kind === 'transducer') {
      if (val !== null) fail('languages values must be null for transducer');
    } else if (kind === 'transducer-lang') {
      if (typeof val !== 'string' || !LOCALE_RE.test(val)) fail('languages values must be locales');
    } else if (val !== null && !(typeof val === 'string' && LOCALE_RE.test(val))) {
      fail('languages value is invalid');
    }
    out[code] = val;
  }
  return out;
}

function checkFiles(v) {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_FILES) fail('files must be a non-empty array');
  const seen = new Set();
  return v.map((f) => {
    if (!isObj(f)) fail('file name missing');
    if (typeof f.name !== 'string' || !FILE_NAME_RE.test(f.name) || f.name.includes('..')) fail('file name is invalid');
    if (seen.has(f.name)) fail('file name is duplicated');
    seen.add(f.name);
    if (!isAllowedFileUrl(f.url)) fail('file url is not pinned to an allowed host');
    if (!Number.isInteger(f.size) || f.size < 1 || f.size > 4e9) fail('file size is invalid');
    if (typeof f.sha256 !== 'string' || !SHA_RE.test(f.sha256)) fail('file sha256 is invalid');
    return { name: f.name, url: f.url, size: f.size, sha256: f.sha256 };
  });
}

function checkConfig(v, files) {
  if (!isObj(v)) fail('config must be an object');
  if (v.featureDim !== 80 && v.featureDim !== 128) fail('config featureDim must be 80 or 128');
  const names = new Set(files.map((f) => f.name));
  const out = { featureDim: v.featureDim };
  if (v.modelType !== undefined) {
    if (typeof v.modelType !== 'string' || !MODEL_TYPE_RE.test(v.modelType)) fail('config modelType is invalid');
    out.modelType = v.modelType;
  }
  for (const k of ['encoder', 'decoder', 'joiner', 'tokens']) {
    if (typeof v[k] !== 'string' || !names.has(v[k])) fail('config ' + k + ' must name a listed file');
    out[k] = v[k];
  }
  const ep = { ...ENDPOINT_DEFAULT };
  if (v.endpoint !== undefined) {
    if (!isObj(v.endpoint)) fail('config endpoint must be an object');
    const ranges = { rule1: [0.1, 10], rule2: [0.1, 10], rule3: [1, 120] };
    for (const k of Object.keys(ranges)) {
      const x = v.endpoint[k];
      if (x === undefined) continue;
      if (!isNum(x) || x < ranges[k][0] || x > ranges[k][1]) fail('config endpoint ' + k + ' is out of range');
      ep[k] = x;
    }
  }
  out.endpoint = ep;
  return out;
}

function checkSource(v) {
  if (!isObj(v) || !isStr(v.name, 100) || !v.name || !httpsUrl(v.url)) fail('source needs a name and an https url');
  return { name: v.name, url: v.url };
}

function checkLicence(v, files) {
  if (!isObj(v) || !isStr(v.name, 100) || !v.name || !httpsUrl(v.url)) fail('licence needs a name and an https url');
  let file = null;
  if (files) {
    if (typeof v.file !== 'string' || !files.some((f) => f.name === v.file)) fail('licence file must name a listed file');
    file = v.file;
  } else if (typeof v.file === 'string' && v.file.length <= 128) {
    file = v.file;
  }
  return { name: v.name, url: v.url, file };
}

function checkScore(v) {
  if (v === undefined) return {};
  if (!isObj(v)) fail('score must be an object');
  const out = {};
  for (const code of Object.keys(v)) {
    const s = v[code];
    if (!CODE_RE.test(code) || !isObj(s) || !isStr(s.test, 40) || !isNum(s.value) || s.value < 0 || s.value > 100) {
      fail('score entry is invalid');
    }
    out[code] = { test: s.test, value: s.value };
  }
  return out;
}

function checkTested(v) {
  if (v === undefined) return {};
  if (!isObj(v)) fail('realShowTested must be an object');
  const out = {};
  for (const code of Object.keys(v)) {
    if (!CODE_RE.test(code) || typeof v[code] !== 'boolean') fail('realShowTested entry is invalid');
    out[code] = v[code];
  }
  return out;
}

function parseEntry(e, knownKinds) {
  if (!isObj(e)) fail('entry is not an object');
  if (typeof e.id !== 'string' || !ID_RE.test(e.id)) fail('id is invalid');
  if (typeof e.version !== 'string' || !VERSION_RE.test(e.version)) fail('version is invalid');
  if (typeof e.kind !== 'string' || e.kind.length > 64) fail('kind must be a string');
  const supported = knownKinds.includes(e.kind);
  const languages = checkLanguages(e.languages, e.kind);
  if (e.tier !== 'light' && e.tier !== 'accurate') fail('tier must be light or accurate');
  const files = supported ? checkFiles(e.files) : [];
  const config = supported ? checkConfig(e.config, files) : null;
  const textCase = e.textCase === undefined ? 'as-is' : e.textCase;
  if (textCase !== 'as-is' && textCase !== 'sentence') fail('textCase is invalid');
  if (e.punctuation !== undefined && typeof e.punctuation !== 'boolean') fail('punctuation must be a boolean');
  if (e.withdrawn !== undefined && typeof e.withdrawn !== 'boolean') fail('withdrawn must be a boolean');
  if (e.withdrawnNote !== undefined && !isStr(e.withdrawnNote, 500)) fail('withdrawnNote is invalid');
  const source = checkSource(e.source);
  const licence = checkLicence(e.licence, supported ? files : null);
  for (const k of ['downloadMB', 'memoryMB']) {
    if (!isNum(e[k]) || e[k] <= 0) fail(k + ' must be a positive number');
  }
  return {
    id: e.id,
    version: e.version,
    kind: e.kind,
    supported,
    tier: e.tier,
    languages,
    files,
    config,
    textCase,
    punctuation: e.punctuation === undefined ? true : e.punctuation,
    source,
    licence,
    downloadMB: e.downloadMB,
    memoryMB: e.memoryMB,
    score: checkScore(e.score),
    realShowTested: checkTested(e.realShowTested),
    withdrawn: e.withdrawn === true,
    withdrawnNote: typeof e.withdrawnNote === 'string' ? e.withdrawnNote : '',
  };
}

function parseLanguage(l) {
  if (!isObj(l) || typeof l.code !== 'string' || !CODE_RE.test(l.code)) return null;
  if (!isStr(l.name, 100) || !l.name || !isStr(l.english, 100) || !l.english) return null;
  return {
    code: l.code,
    name: l.name,
    english: l.english,
    dir: l.dir === 'rtl' ? 'rtl' : 'ltr',
    charWrap: l.charWrap === true,
    soniox: l.soniox === true,
  };
}

function parseModelList(raw, opts) {
  const empty = { schema: 0, models: [], skipped: [], languages: [] };
  try {
    const knownKinds = Array.isArray(opts && opts.knownKinds) ? opts.knownKinds : [];
    const maxSchema = opts && Number.isInteger(opts.maxSchema) ? opts.maxSchema : LIST_SCHEMA;
    if (!isObj(raw)) return { ok: false, error: 'not an object', ...empty };
    const schema = raw.schema;
    if (!Number.isInteger(schema)) return { ok: false, error: 'bad schema', ...empty };
    if (schema > maxSchema) return { ok: false, error: 'newer schema', ...empty, schema };
    const models = [];
    const skipped = [];
    const rawModels = Array.isArray(raw.models) ? raw.models.slice(0, MAX_MODELS) : [];
    rawModels.forEach((e, index) => {
      try {
        models.push(parseEntry(e, knownKinds));
      } catch (err) {
        const item = { index, reason: err instanceof Skip ? err.message : 'entry could not be read' };
        try { if (isObj(e) && typeof e.id === 'string' && ID_RE.test(e.id)) item.id = e.id; } catch (_) { /* ignore */ }
        skipped.push(item);
      }
    });
    const languages = [];
    const rawLangs = Array.isArray(raw.languages) ? raw.languages.slice(0, MAX_LANGUAGES) : [];
    for (const l of rawLangs) {
      try {
        const p = parseLanguage(l);
        if (p) languages.push(p);
      } catch (_) { /* skip */ }
    }
    return { ok: true, schema, models, skipped, languages };
  } catch (_) {
    return { ok: false, error: 'unreadable list', ...empty };
  }
}

// For each id, the last entry in the array that isn't withdrawn.
function currentEntries(models) {
  const map = new Map();
  for (const m of Array.isArray(models) ? models : []) {
    if (m && !m.withdrawn) map.set(m.id, m);
  }
  return map;
}

module.exports = { parseModelList, currentEntries, isAllowedFileUrl, LIST_SCHEMA };
