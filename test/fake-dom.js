'use strict';
// A minimal DOM, fake timers and a vm context for loading the renderer's classic scripts under
// node --test (no dependency). Covers only what the scripts under test use.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

class FakeNode {
  constructor(doc) { this.ownerDocument = doc; this.parentNode = null; this.childNodes = []; }
  get textContent() { return this.childNodes.map((c) => c.textContent).join(''); }
  set textContent(v) {
    for (const c of this.childNodes) c.parentNode = null;
    this.childNodes = [];
    if (v !== '' && v !== null && v !== undefined) this.appendChild(this.ownerDocument.createTextNode(String(v)));
  }
  appendChild(n) {
    if (n.parentNode) n.parentNode.removeChild(n);
    n.parentNode = this;
    this.childNodes.push(n);
    return n;
  }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === 'string' ? this.ownerDocument.createTextNode(n) : n); }
  replaceChildren(...ns) { this.textContent = ''; this.append(...ns); }
  removeChild(n) {
    const i = this.childNodes.indexOf(n);
    if (i >= 0) this.childNodes.splice(i, 1);
    n.parentNode = null;
    return n;
  }
  remove() { if (this.parentNode) this.parentNode.removeChild(this); }
  contains(n) { for (let x = n; x; x = x.parentNode) if (x === this) return true; return false; }
}

class FakeText extends FakeNode {
  constructor(doc, s) { super(doc); this.data = s; }
  get textContent() { return this.data; }
  set textContent(v) { this.data = String(v); }
}

class FakeElement extends FakeNode {
  constructor(doc, tag) {
    super(doc);
    this.tagName = String(tag).toUpperCase();
    this.className = '';
    this.dataset = {};
    this.style = {};
    this.listeners = {};
    this.disabled = false;
    this.hidden = false;
    this.dir = '';
    this.type = '';
    this.href = '';
    this.id = '';
    this.scrollTop = 0;
  }
  get children() { return this.childNodes.filter((n) => n instanceof FakeElement); }
  get classList() {
    const el = this;
    const list = () => el.className.split(/\s+/).filter(Boolean);
    return {
      contains: (c) => list().includes(c),
      add: (...cs) => { el.className = Array.from(new Set([...list(), ...cs])).join(' '); },
      remove: (...cs) => { el.className = list().filter((x) => !cs.includes(x)).join(' '); },
      toggle: (c, on) => {
        const want = on === undefined ? !list().includes(c) : !!on;
        if (want) el.classList.add(c); else el.classList.remove(c);
        return want;
      },
    };
  }
  setAttribute(name, value) { (this.attrs = this.attrs || {})[name] = String(value); }
  getAttribute(name) { return this.attrs && name in this.attrs ? this.attrs[name] : null; }
  addEventListener(type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter((f) => f !== fn); }
  dispatchEvent(ev) {
    if (!ev.target) ev.target = this;
    for (const fn of (this.listeners[ev.type] || []).slice()) fn(ev);
    return true;
  }
  click() {
    if (this.disabled) return; // like a browser: a disabled button gets no click
    this.dispatchEvent({ type: 'click', target: this, preventDefault() {} });
  }
  focus() { this.ownerDocument.activeElement = this; }
}

function createDocument(ids) {
  const doc = {
    listeners: {},
    activeElement: null,
    createElement: (tag) => new FakeElement(doc, tag),
    createTextNode: (s) => new FakeText(doc, s),
    getElementById: (id) => byId[id] || null,
    addEventListener(type, fn) { (doc.listeners[type] = doc.listeners[type] || []).push(fn); },
    removeEventListener() {},
    dispatchEvent(ev) { for (const fn of (doc.listeners[ev.type] || []).slice()) fn(ev); return true; },
  };
  const root = new FakeElement(doc, 'html');
  doc.documentElement = root;
  const byId = {};
  for (const id of ids) {
    const el = new FakeElement(doc, 'div');
    el.id = id;
    root.appendChild(el);
    byId[id] = el;
  }
  doc.body = root;
  return doc;
}

// Timers driven by tick(ms); requestAnimationFrame callbacks run on frame().
function createClock() {
  let now = 0;
  let seq = 0;
  const timers = new Map(); // id -> { at, fn, every }
  let frames = [];
  const clock = {
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + (ms || 0), fn }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    setInterval: (fn, ms) => { const id = ++seq; timers.set(id, { at: now + ms, fn, every: ms }); return id; },
    clearInterval: (id) => { timers.delete(id); },
    requestAnimationFrame: (fn) => { frames.push(fn); return frames.length; },
    frame() { const f = frames; frames = []; for (const fn of f) fn(now); },
    tick(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (!next || t.at < next[1].at)) next = [id, t];
        if (!next) break;
        const [id, t] = next;
        now = t.at;
        if (t.every) t.at += t.every; else timers.delete(id);
        t.fn();
      }
      now = end;
    },
    get now() { return now; },
  };
  return clock;
}

// Lets pending promise callbacks run (several turns, for chained awaits).
async function settle(n = 8) { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); }

// A vm context that looks enough like the control window to run the given classic scripts.
function loadScripts(files, { ids = [], globals = {} } = {}) {
  const document = createDocument(ids);
  const clock = createClock();
  const winListeners = {};
  const ctx = {
    document,
    console,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval,
    clearInterval: clock.clearInterval,
    requestAnimationFrame: clock.requestAnimationFrame,
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init && init.detail; } },
    addEventListener(type, fn) { (winListeners[type] = winListeners[type] || []).push(fn); },
    dispatchEvent(ev) { for (const fn of winListeners[ev.type] || []) fn(ev); return true; },
    ...globals,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const root = path.join(__dirname, '..');
  for (const f of files) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx, { filename: f });
  return { ctx, document, clock, winListeners };
}

// Every element under root (depth first) that matches pred.
function findAll(root, pred) {
  const out = [];
  (function walk(n) {
    for (const c of n.childNodes) {
      if (c instanceof FakeElement) {
        if (pred(c)) out.push(c);
        walk(c);
      }
    }
  })(root);
  return out;
}
const hasClass = (el, c) => el.className.split(/\s+/).includes(c);
// The [Hebrew, English] text of a bilingual pair inside el.
function pairText(el) {
  const he = findAll(el, (x) => hasClass(x, 'lang-he'))[0];
  const en = findAll(el, (x) => hasClass(x, 'lang-en'))[0];
  return [he ? he.textContent : null, en ? en.textContent : null];
}

module.exports = { loadScripts, settle, findAll, hasClass, pairText };
