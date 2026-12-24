'use strict';
// Downloads a pinned model (Hugging Face + onque.io licence) into the model store:
// resumes after drops, verifies size + sha256 of every file, installs only complete models.
// Runs in the Electron main process (Node 20: global fetch, Readable.fromWeb, fs.promises.statfs).
const nodeFs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline, finished } = require('stream/promises');
const { once } = require('events');

class DownloadError extends Error {
  constructor(code, detail, extra) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'DownloadError';
    this.code = code; // 'disk' | 'network' | 'http' | 'verify' | 'redirect' | 'cancelled'
    this.detail = detail;
    if (extra && extra.neededMB !== undefined) this.neededMB = extra.neededMB;
  }
}

function isAllowedRedirect(url) {
  let u;
  try { u = new URL(url); } catch (_) { return false; }
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  return h === 'huggingface.co' || h === 'onque.io' || h.endsWith('.hf.co');
}

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

async function discard(res) {
  try { if (res && res.body && res.body.cancel) await res.body.cancel(); } catch (_) { /* ignore */ }
}

async function fetchAllowed(url, { fetch: doFetch = fetch, headers, signal, maxRedirects = 5 } = {}) {
  let current = String(url);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isAllowedRedirect(current)) {
      let host;
      try { host = new URL(current).host; } catch (_) { host = 'invalid-url'; }
      throw new DownloadError('redirect', host);
    }
    const res = await doFetch(current, { headers, signal, redirect: 'manual' });
    if (!REDIRECT_STATUS.has(res.status)) return res;
    const loc = res.headers.get('location');
    await discard(res);
    if (!loc) throw new DownloadError('redirect', 'missing location');
    try { current = new URL(loc, current).toString(); } catch (_) { throw new DownloadError('redirect', 'bad location'); }
  }
  throw new DownloadError('redirect', 'too many redirects');
}

async function freeBytesOf(dir) {
  let p = path.resolve(dir);
  for (;;) {
    try {
      const s = await nodeFs.promises.statfs(p);
      return Number(s.bavail) * Number(s.bsize);
    } catch (e) {
      const parent = path.dirname(p);
      if (parent === p) throw e;
      p = parent;
    }
  }
}

// Waits ms, or less: an abort on signal ends the wait at once (the caller then sees the abort).
function realSleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal && signal.aborted) { resolve(); return; }
    const done = () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    if (signal) signal.addEventListener('abort', done, { once: true });
  });
}

async function sha256OfFile(fs, file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest('hex');
}

async function downloadModel(entry, {
  store, fetch: doFetch = fetch, userAgent, freeBytes = freeBytesOf, signal, onProgress,
  retryDelays = [1000, 3000, 10000], createWriteStream = nodeFs.createWriteStream,
  now = Date.now, sleep = realSleep, fs = nodeFs,
} = {}) {
  const { id, version, files } = entry;
  const totalBytes = files.reduce((a, f) => a + f.size, 0);
  let partial = null;

  const checkAbort = () => { if (signal && signal.aborted) throw new DownloadError('cancelled'); };
  const sizeOnDisk = (p) => { try { return fs.statSync(p).size; } catch (_) { return 0; } };

  let lastEmit = -Infinity;
  let done = 0;
  const progress = (force) => {
    if (!onProgress) return;
    const t = now();
    if (!force && t - lastEmit < 250) return;
    lastEmit = t;
    onProgress({ id, phase: 'download', doneBytes: done, totalBytes });
  };

  const MIB = 1048576;
  const MAX_REQUESTS = 20; // per file, across resumes and the one re-download
  class WrongFile extends Error {} // answer of the wrong size: treated like a sha256 mismatch

  const remainingBytes = () => files.reduce((a, g) => a + Math.max(0, g.size - (partial ? sizeOnDisk(path.join(partial, g.name)) : 0)), 0);
  const diskError = () => new DownloadError('disk', 'ENOSPC', { neededMB: Math.ceil(remainingBytes() * 1.1 / 1e6) });

  // Gets one file fully onto disk, resuming after dropped connections.
  // st = { requests, failures, sinceFail } is shared by both download rounds of a file.
  async function fetchFile(f, file, doneBefore, st) {
    // A drop: wait the next retry delay, or give up once the delays or the request budget run out.
    const drop = async (why) => {
      if (st.sinceFail >= MIB) { st.failures = 0; st.sinceFail = 0; }
      if (st.failures >= retryDelays.length || st.requests >= MAX_REQUESTS) throw new DownloadError('network', `${why}: ${f.name}`);
      await sleep(retryDelays[st.failures++], signal); // a Cancel ends the wait
      checkAbort();
    };
    for (;;) {
      checkAbort();
      let have = sizeOnDisk(file);
      if (have >= f.size) return; // complete (an oversize file fails the check below)
      if (st.requests >= MAX_REQUESTS) throw new DownloadError('network', `too many attempts: ${f.name}`);
      st.requests++;
      let writeErr = null;
      let clean = false; // body ended without an error
      let status = 0;
      let got = 0;
      let expected = 0;
      try {
        const headers = { 'User-Agent': userAgent };
        if (have > 0) headers.Range = `bytes=${have}-`;
        const res = await fetchAllowed(f.url, { fetch: doFetch, headers, signal });
        status = res.status;
        if (status === 200) {
          have = 0; // server ignored Range (or fresh start): overwrite from the top
        } else if (status !== 206) {
          await discard(res);
          throw new DownloadError('http', `${status} ${f.name}`);
        }
        // fetch decodes gzip/br itself, so for an encoded answer Content-Length is the compressed size.
        const enc = (res.headers.get('content-encoding') || '').trim().toLowerCase();
        const encoded = enc !== '' && enc !== 'identity';
        if (status === 206 && encoded) {
          // A coded slice can't be appended. Not a network failure and not a wrong-file round: start over without Range.
          await discard(res);
          if (!headers.Range) throw new WrongFile(); // a 206 to a request without Range is wrong
          fs.rmSync(file, { force: true });
          continue;
        }
        expected = f.size - have;
        const cl = res.headers.get('content-length');
        if (!encoded && cl !== null && cl !== '' && Number(cl) !== expected) { await discard(res); throw new WrongFile(); }
        if (!res.body) throw new Error('empty response body');
        const ws = createWriteStream(file, { flags: have > 0 ? 'a' : 'w' });
        ws.on('error', (e) => { if (!writeErr) writeErr = e; });
        const src = Readable.fromWeb(res.body);
        let readErr = null;
        let overflow = false;
        try {
          for await (let chunk of src) {
            if (writeErr) break;
            if (got + chunk.length > expected) { chunk = chunk.subarray(0, expected - got); overflow = true; }
            if (chunk.length && !ws.write(chunk) && !writeErr) await once(ws, 'drain').catch(() => {});
            got += chunk.length;
            st.sinceFail += chunk.length;
            done = doneBefore + have + got;
            progress(false);
            if (overflow) break; // never write past the pinned size
          }
          clean = !overflow;
        } catch (e) { readErr = e; }
        src.destroy();
        // Flush what arrived so a resume starts after it, even when the connection dropped.
        ws.end();
        await finished(ws).catch(() => {});
        if (writeErr) throw writeErr;
        if (readErr) throw readErr;
        if (overflow) throw new WrongFile();
        if (clean && status === 200 && got < expected) throw new WrongFile(); // a full answer that ends short
      } catch (e) {
        if (signal && signal.aborted) throw new DownloadError('cancelled');
        if (e instanceof WrongFile) throw e;
        const werr = writeErr || (e && e.code === 'ENOSPC' ? e : null);
        if (werr) {
          if (werr.code === 'ENOSPC') throw diskError();
          throw new DownloadError('network', `${werr.message || werr}: ${f.name}`);
        }
        if (e instanceof DownloadError) throw e;
        await drop(String((e && e.message) || e));
        continue;
      }
      if (sizeOnDisk(file) < f.size) await drop('connection closed early'); // 206 body ended early: a drop
    }
  }

  try {
    checkAbort();
    const needed = files.reduce((a, f) => a + f.size, 0) * 1.1;
    const free = await freeBytes(store.root);
    if (free < needed) throw new DownloadError('disk', 'not enough free space', { neededMB: Math.ceil(needed / 1e6) });

    partial = store.freshPartial(id, version);
    let doneBefore = 0;
    for (const f of files) {
      const file = path.join(partial, f.name);
      let ok = false;
      const st = { requests: 0, failures: 0, sinceFail: 0 };
      for (let attempt = 0; attempt < 2 && !ok; attempt++) {
        try {
          await fetchFile(f, file, doneBefore, st);
          checkAbort();
          ok = sizeOnDisk(file) === f.size && (await sha256OfFile(fs, file)) === f.sha256;
        } catch (e) {
          if (!(e instanceof WrongFile)) throw e;
        }
        if (!ok) fs.rmSync(file, { force: true }); // second try starts from byte 0
      }
      if (!ok) throw new DownloadError('verify', f.name);
      doneBefore += f.size;
      done = doneBefore;
      progress(false);
    }
    progress(true);
    if (onProgress) onProgress({ id, phase: 'verify' });

    checkAbort();
    store.finalize(id, version, entry);
    partial = null;
    return store.get(id);
  } catch (e) {
    if (partial) { try { fs.rmSync(partial, { recursive: true, force: true }); } catch (_) { /* ignore */ } }
    if (e instanceof DownloadError) throw e;
    if (signal && signal.aborted) throw new DownloadError('cancelled');
    throw e;
  }
}

module.exports = { isAllowedRedirect, fetchAllowed, downloadModel, DownloadError, freeBytesOf };
