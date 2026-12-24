'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Writable } = require('stream');
const { createModelStore } = require('../ai/model-store');
const { downloadModel, fetchAllowed, isAllowedRedirect, DownloadError, freeBytesOf } = require('../ai/model-download');

const UA = 'LiveText/1.1.0';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const HF = 'https://huggingface.co/o/r/resolve/' + 'a'.repeat(40) + '/';

function mkRoot() { return fs.mkdtempSync(path.join(os.tmpdir(), 'dl-')); }

function makeEntry(bufs) {
  return {
    id: 'm', version: '1', kind: 'sherpa', supported: true, tier: 'light', languages: { en: 'en' },
    config: { type: 'whisper' }, textCase: 'raw', punctuation: true, source: 'x', licence: 'MIT',
    downloadMB: 1, memoryMB: 1, score: 5, realShowTested: false,
    files: Object.entries(bufs).map(([name, b]) => ({ name, url: HF + name, size: b.length, sha256: sha(b) })),
  };
}

// Fake fetch serving buffers by URL. cfg[url]: { failAfter, ignoreRange, redirect, wrongOnce, wrongAlways, status }
function fakeFetch(served, cfg = {}) {
  const calls = [];
  const used = {};
  async function f(url, opts = {}) {
    calls.push({ url, headers: { ...(opts.headers || {}) }, opts });
    const c = cfg[url] || {};
    if (c.redirect) return new Response(null, { status: 302, headers: { location: c.redirect } });
    if (c.status) return new Response('nope', { status: c.status });
    let buf = served[url];
    if (!buf) return new Response('nope', { status: 404 });
    const n = (used[url] = (used[url] || 0) + 1);
    if (c.wrongAlways || (c.wrongOnce && n === 1)) buf = Buffer.alloc(buf.length, 0x58);
    let start = 0; let status = 200;
    const range = opts.headers && opts.headers.Range;
    if (range && !c.ignoreRange) { start = Number(/bytes=(\d+)-/.exec(range)[1]); status = 206; }
    const body = buf.subarray(start);
    const failAt = c.failAfter !== undefined && !c.failedOnce ? c.failAfter : undefined;
    if (failAt !== undefined) c.failedOnce = true;
    let sent = 0;
    const stream = new ReadableStream({
      pull(ctl) {
        if (failAt !== undefined && sent >= failAt) { ctl.error(new Error('ECONNRESET')); return; }
        if (sent >= body.length) { ctl.close(); return; }
        const end = failAt !== undefined ? Math.min(failAt, body.length) : Math.min(sent + 4, body.length);
        ctl.enqueue(new Uint8Array(body.subarray(sent, Math.min(sent + 4, end))));
        sent = Math.min(sent + 4, end);
      },
      cancel() {},
    });
    return new Response(stream, { status });
  }
  f.calls = calls;
  return f;
}

function setup(bufs, cfg) {
  const root = mkRoot();
  const store = createModelStore({ root });
  const entry = makeEntry(bufs);
  const served = {};
  for (const f of entry.files) served[f.url] = bufs[f.name];
  const fetch = fakeFetch(served, cfg ? cfg(entry) : {});
  const base = { store, fetch, userAgent: UA, freeBytes: async () => 1e12, retryDelays: [1, 1], sleep: async () => {} };
  return { root, store, entry, fetch, base };
}

const A = Buffer.from('hello model bytes 0123456789'.repeat(5));
const B = Buffer.from('licence text, second file');

test('installs a model and leaves no partial', async () => {
  const { root, store, entry, base } = setup({ 'a.bin': A, 'b.txt': B });
  const m = await downloadModel(entry, base);
  assert.equal(m.id, 'm');
  assert.equal(m.version, '1');
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'a.bin')), A);
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'b.txt')), B);
  assert.ok(!fs.existsSync(path.join(root, 'm', '1.partial')));
  assert.equal(store.installed().length, 1);
});

test('resumes with Range after a dropped connection', async () => {
  const { root, entry, fetch, base } = setup({ 'a.bin': A }, (e) => ({ [e.files[0].url]: { failAfter: 20 } }));
  await downloadModel(entry, base);
  const reqs = fetch.calls;
  assert.equal(reqs.length, 2);
  assert.equal(reqs[0].headers.Range, undefined);
  const n = Number(/^bytes=(\d+)-$/.exec(reqs[1].headers.Range)[1]); // whatever reached the disk before the drop
  assert.ok(n > 0 && n <= 20, reqs[1].headers.Range);
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'a.bin')), A);
});

test('restarts the file when the server ignores Range', async () => {
  const { root, entry, fetch, base } = setup({ 'a.bin': A }, (e) => ({ [e.files[0].url]: { failAfter: 20, ignoreRange: true } }));
  await downloadModel(entry, base);
  assert.equal(fetch.calls.length, 2);
  assert.ok(fetch.calls[1].headers.Range);
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'a.bin')), A);
});

test('gives up with network after the retry delays run out', async () => {
  const { entry, base, store } = setup({ 'a.bin': A }, (e) => ({ [e.files[0].url]: { failAfter: 0, failedOnce: false } }));
  let n = 0;
  const f = async (url, o) => { n++; throw new TypeError('fetch failed'); };
  await assert.rejects(downloadModel(entry, { ...base, fetch: f }), (e) => e.code === 'network');
  assert.equal(n, 3);
  assert.equal(store.installed().length, 0);
});

test('retries once on a fingerprint mismatch, then refuses', async () => {
  let s = setup({ 'a.bin': A }, (e) => ({ [e.files[0].url]: { wrongOnce: true } }));
  await downloadModel(s.entry, s.base);
  assert.equal(s.store.installed().length, 1);
  assert.equal(s.fetch.calls.length, 2);
  assert.equal(s.fetch.calls[1].headers.Range, undefined);

  s = setup({ 'a.bin': A }, (e) => ({ [e.files[0].url]: { wrongAlways: true } }));
  await assert.rejects(downloadModel(s.entry, s.base), (e) => e.code === 'verify' && /a\.bin/.test(e.detail));
  assert.equal(s.store.installed().length, 0);
  assert.ok(!fs.existsSync(path.join(s.root, 'm', '1.partial')));
});

test('http errors are not retried', async () => {
  const { entry, base, fetch } = setup({ 'a.bin': A }, (e) => ({ [e.files[0].url]: { status: 404 } }));
  await assert.rejects(downloadModel(entry, base), (e) => e.code === 'http');
  assert.equal(fetch.calls.length, 1);
});

test('refuses before any request when the disk is short', async () => {
  const { entry, base, fetch } = setup({ 'a.bin': A, 'b.txt': B });
  const total = A.length + B.length;
  await assert.rejects(
    downloadModel(entry, { ...base, freeBytes: async () => total }),
    (e) => e.code === 'disk' && e.neededMB === Math.ceil(total * 1.1 / 1e6));
  assert.equal(fetch.calls.length, 0);
});

test('disk full while writing stops and cleans up', async () => {
  const { root, entry, base } = setup({ 'a.bin': A });
  const createWriteStream = () => new Writable({
    write(chunk, enc, cb) { const e = new Error('no space'); e.code = 'ENOSPC'; cb(e); },
  });
  await assert.rejects(downloadModel(entry, { ...base, createWriteStream }), (e) => e.code === 'disk');
  assert.ok(!fs.existsSync(path.join(root, 'm', '1.partial')));
  assert.ok(!fs.existsSync(path.join(root, 'm', '1')));
});

test('follows redirects to Hugging Face storage only', async () => {
  const url = HF + 'a.bin';
  const good = fakeFetch({ 'https://cas-bridge.xethub.hf.co/x': A }, { [url]: { redirect: 'https://cas-bridge.xethub.hf.co/x' } });
  const res = await fetchAllowed(url, { fetch: good, headers: { 'User-Agent': UA } });
  assert.equal(res.status, 200);
  assert.equal(good.calls.length, 2);

  const rel = fakeFetch({ 'https://huggingface.co/y': A }, { [url]: { redirect: '/y' } });
  assert.equal((await fetchAllowed(url, { fetch: rel })).status, 200);

  const bad = fakeFetch({ 'https://evil.example/x': A }, { [url]: { redirect: 'https://evil.example/x' } });
  await assert.rejects(fetchAllowed(url, { fetch: bad }), (e) => e instanceof DownloadError && e.code === 'redirect' && e.detail === 'evil.example');
  assert.equal(bad.calls.length, 1);

  const first = fakeFetch({});
  await assert.rejects(fetchAllowed('https://evil.example/a', { fetch: first }), (e) => e.code === 'redirect');
  assert.equal(first.calls.length, 0);

  const loop = fakeFetch({}, { [url]: { redirect: url } });
  await assert.rejects(fetchAllowed(url, { fetch: loop, maxRedirects: 3 }), (e) => e.code === 'redirect');
  assert.equal(loop.calls[0].opts.redirect, 'manual');
});

test('isAllowedRedirect', () => {
  assert.ok(isAllowedRedirect('https://huggingface.co/a'));
  assert.ok(isAllowedRedirect('https://cdn-lfs.hf.co/a'));
  assert.ok(isAllowedRedirect('https://onque.io/downloads/x'));
  assert.ok(!isAllowedRedirect('http://huggingface.co/a'));
  assert.ok(!isAllowedRedirect('https://hf.co.evil.example/a'));
  assert.ok(!isAllowedRedirect('https://evilhuggingface.co/a'));
  assert.ok(!isAllowedRedirect('not a url'));
});

test('cancel removes the partial', async () => {
  const { root, entry, base } = setup({ 'a.bin': A });
  const ac = new AbortController();
  const f = async (url, opts) => {
    const stream = new ReadableStream({
      start(ctl) {
        ctl.enqueue(new Uint8Array(A.subarray(0, 8)));
        opts.signal.addEventListener('abort', () => ctl.error(new DOMException('aborted', 'AbortError')));
        setTimeout(() => ac.abort(), 5);
      },
    });
    return new Response(stream, { status: 200 });
  };
  await assert.rejects(downloadModel(entry, { ...base, fetch: f, signal: ac.signal }), (e) => e.code === 'cancelled');
  assert.ok(!fs.existsSync(path.join(root, 'm', '1.partial')));

  const pre = new AbortController(); pre.abort();
  const s2 = setup({ 'a.bin': A });
  await assert.rejects(downloadModel(s2.entry, { ...s2.base, signal: pre.signal }), (e) => e.code === 'cancelled');
  assert.equal(s2.fetch.calls.length, 0);
});

test('cancel during a retry wait ends the download at once', async () => {
  // The real (default) sleep with a 10 s back-off: Cancel must not wait it out.
  const { root, entry, base } = setup({ 'a.bin': A });
  const ac = new AbortController();
  let n = 0;
  const f = async () => { n++; setTimeout(() => ac.abort(), 30); throw new TypeError('fetch failed'); };
  const t0 = Date.now();
  await assert.rejects(downloadModel(entry, { ...base, fetch: f, signal: ac.signal, sleep: undefined, retryDelays: [10000, 10000] }),
    (e) => e instanceof DownloadError && e.code === 'cancelled');
  const ms = Date.now() - t0;
  assert.ok(ms < 2000, `took ${ms} ms`);
  assert.equal(n, 1, 'no request after the cancel');
  assert.ok(!fs.existsSync(path.join(root, 'm', '1.partial')));
});

test('sends only the User-Agent (and Range) headers', async () => {
  const { entry, base, fetch } = setup({ 'a.bin': A, 'b.txt': B }, (e) => ({ [e.files[0].url]: { failAfter: 12 } }));
  await downloadModel(entry, base);
  assert.ok(fetch.calls.length >= 3);
  for (const c of fetch.calls) {
    assert.ok(Object.keys(c.headers).every((k) => ['user-agent', 'range'].includes(k.toLowerCase())), JSON.stringify(c.headers));
    assert.equal(c.headers['User-Agent'], UA);
  }
});

test('progress is throttled to 250 ms and ends with verify', async () => {
  const { entry, base } = setup({ 'a.bin': A });
  const events = [];
  let t = 0;
  await downloadModel(entry, { ...base, now: () => (t += 10), onProgress: (e) => events.push(e) });
  const dl = events.filter((e) => e.phase === 'download');
  assert.ok(dl.length >= 2 && dl.length < 12, `got ${dl.length}`);
  assert.equal(dl[dl.length - 1].doneBytes, A.length);
  assert.equal(dl[0].totalBytes, A.length);
  assert.deepEqual(events[events.length - 1], { id: 'm', phase: 'verify' });
});

test('freeBytesOf walks up to an existing ancestor', async () => {
  const n = await freeBytesOf(path.join(mkRoot(), 'not', 'there'));
  assert.ok(Number.isFinite(n) && n > 0);
});

// --- fix round 1 ---
const BIG = Buffer.alloc(1000000, 7);

function htmlFetch(body, { contentLength = true, calls = [] } = {}) {
  return async (url, opts) => {
    calls.push({ url, headers: { ...opts.headers } });
    const headers = contentLength ? { 'content-length': String(body.length) } : {};
    return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(body)); c.close(); } }), { status: 200, headers });
  };
}

test('venue Wi-Fi login page with Content-Length is a verify failure with no sleeps', async () => {
  const { entry, base, store, root } = setup({ 'a.bin': BIG });
  const html = Buffer.from('<html>'.padEnd(2000, 'x'));
  let slept = 0;
  const calls = [];
  await assert.rejects(downloadModel(entry, { ...base, fetch: htmlFetch(html, { calls }), sleep: async () => { slept++; } }),
    (e) => e.code === 'verify' && /a\.bin/.test(e.detail));
  assert.equal(slept, 0);
  assert.equal(calls.length, 2); // original try + one re-download from byte 0
  assert.equal(store.installed().length, 0);
  assert.ok(!fs.existsSync(path.join(root, 'm', '1.partial')));
});

test('login page without Content-Length ends short twice: verify, not a network loop', async () => {
  // A 200 is the whole file, so a clean end before the pinned size is a wrong answer (same as a bad sha256).
  const { entry, base, store } = setup({ 'a.bin': BIG });
  let slept = 0;
  await assert.rejects(downloadModel(entry, { ...base, fetch: htmlFetch(Buffer.from('<html>login</html>'), { contentLength: false }), sleep: async () => { slept++; } }),
    (e) => e.code === 'verify');
  assert.equal(slept, 0);
  assert.equal(store.installed().length, 0);
});

test('a body longer than the pinned size stops at size and fails verify', async () => {
  const { entry, base } = setup({ 'a.bin': A });
  const written = [];
  const createWriteStream = () => new Writable({ write(c, e, cb) { written.push(c.length); cb(); } });
  let pulls = 0;
  const f = async () => new Response(new ReadableStream({
    pull(c) { pulls++; c.enqueue(new Uint8Array(10)); }, // endless
  }), { status: 200 });
  await assert.rejects(downloadModel(entry, { ...base, fetch: f, createWriteStream }), (e) => e.code === 'verify');
  const per = written.reduce((a, b) => a + b, 0) / 2; // two rounds
  assert.ok(per <= A.length, `wrote ${per}`);
  assert.ok(pulls < 100, `pulls ${pulls}`);
});

test('a drip server (1 byte then drop) ends as network within 20 requests', async () => {
  const { entry, base, store } = setup({ 'a.bin': A });
  let n = 0;
  const f = async () => {
    n++;
    return new Response(new ReadableStream({
      pull(c) { c.enqueue(new Uint8Array([1])); c.error(new Error('ECONNRESET')); },
    }), { status: 200 });
  };
  await assert.rejects(downloadModel(entry, { ...base, fetch: f, retryDelays: [1, 1, 1] }), (e) => e.code === 'network' && /a\.bin/.test(e.detail));
  assert.ok(n <= 20, `requests ${n}`);
  assert.equal(store.installed().length, 0);
});

test('ENOSPC while writing carries neededMB', async () => {
  const { entry, base } = setup({ 'a.bin': BIG });
  const createWriteStream = () => new Writable({ write(c, e, cb) { const x = new Error('full'); x.code = 'ENOSPC'; cb(x); } });
  await assert.rejects(downloadModel(entry, { ...base, createWriteStream }),
    (e) => e.code === 'disk' && e.neededMB === Math.ceil(BIG.length * 1.1 / 1e6));
});

test('a 404 names the file in the detail', async () => {
  const { entry, base } = setup({ 'encoder.int8.onnx': A }, (e) => ({ [e.files[0].url]: { status: 404 } }));
  await assert.rejects(downloadModel(entry, base), (e) => e.code === 'http' && /404 encoder\.int8\.onnx/.test(e.detail));
});

// --- fix round 2 ---
function dropAfter30() {
  let sent = false;
  return new ReadableStream({ pull(c) { if (!sent) { sent = true; c.enqueue(new Uint8Array(A.subarray(0, 30))); } else return new Promise((r) => setTimeout(() => { c.error(new Error('ECONNRESET')); r(); }, 20)); } });
}
test('a gzip-encoded 200 whose Content-Length is the compressed size installs', async () => {
  const { root, entry, base } = setup({ 'tokens.txt': A });
  const f = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A)); c.close(); } }),
    { status: 200, headers: { 'content-encoding': 'gzip', 'content-length': String(Math.floor(A.length / 3)) } });
  await downloadModel(entry, { ...base, fetch: f });
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'tokens.txt')), A);
});

test('a legitimate 206 resume with Content-Length = size - have installs', async () => {
  const { root, entry, base } = setup({ 'a.bin': A });
  const reqs = [];
  const f = async (url, opts) => {
    reqs.push(opts.headers.Range);
    if (!opts.headers.Range) {
      return new Response(dropAfter30(), { status: 200 });
    }
    const have = Number(/bytes=(\d+)-/.exec(opts.headers.Range)[1]);
    const rest = A.subarray(have);
    return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(rest)); c.close(); } }),
      { status: 206, headers: { 'content-length': String(rest.length) } });
  };
  await downloadModel(entry, { ...base, fetch: f });
  assert.equal(reqs.length, 2);
  assert.ok(reqs[1]);
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'a.bin')), A);
});

test('a br-encoded 206 slice restarts the file without Range and keeps the wrong-file budget', async () => {
  const { root, entry, base } = setup({ 'a.bin': A });
  const ranges = [];
  let n = 0;
  const f = async (url, opts) => {
    n++;
    ranges.push(opts.headers.Range);
    if (n === 1) return new Response(dropAfter30(), { status: 200 });
    if (n === 2) {
      return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A.subarray(30))); c.close(); } }),
        { status: 206, headers: { 'content-encoding': 'br', 'content-length': '7' } });
    }
    const body = n === 3 ? Buffer.alloc(A.length, 0x58) : A; // genuine sha mismatch once, then good
    return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(body)); c.close(); } }), { status: 200 });
  };
  await downloadModel(entry, { ...base, fetch: f });
  assert.equal(ranges[1], 'bytes=30-');
  assert.equal(ranges[2], undefined); // restart sends no Range
  assert.equal(n, 4); // mismatch still got its one re-download
  assert.deepEqual(fs.readFileSync(path.join(root, 'm', '1', 'a.bin')), A);
});

test('an encoded 206 to a request without Range is a wrong file', async () => {
  const { entry, base } = setup({ 'a.bin': A });
  const f = async () => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(A)); c.close(); } }),
    { status: 206, headers: { 'content-encoding': 'gzip' } });
  await assert.rejects(downloadModel(entry, { ...base, fetch: f }), (e) => e.code === 'verify');
});
