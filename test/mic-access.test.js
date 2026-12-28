'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { refusedByMac, refusalMessage } = require('../ai/mic-access.js');

const ROOT = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

test('a microphone that macOS refuses is told apart from every other failure', () => {
  assert.strictEqual(refusedByMac({ name: 'NotAllowedError' }, 'MacIntel'), true);
  assert.strictEqual(refusedByMac({ name: 'NotFoundError' }, 'MacIntel'), false);     // unplugged
  assert.strictEqual(refusedByMac({ name: 'NotReadableError' }, 'MacIntel'), false);  // busy
  assert.strictEqual(refusedByMac({ name: 'TimeoutError' }, 'MacIntel'), false);
  assert.strictEqual(refusedByMac(null, 'MacIntel'), false);
  assert.strictEqual(refusedByMac(undefined, 'MacIntel'), false);
});

test('on Windows and Linux the message stays as it was', () => {
  assert.strictEqual(refusedByMac({ name: 'NotAllowedError' }, 'Win32'), false);
  assert.strictEqual(refusedByMac({ name: 'NotAllowedError' }, 'Linux x86_64'), false);
  assert.strictEqual(refusedByMac({ name: 'NotAllowedError' }, undefined), false);
});

test('the refusal says what does not work, that the rest does, and where to allow it', () => {
  const m = refusalMessage();
  assert.strictEqual(m.tone, 'error');
  // English
  assert.match(m.en, /microphone/i);
  assert.match(m.en, /AI captions/);
  assert.match(m.en, /voice follow/i);
  assert.match(m.en, /System Settings > Privacy & Security > Microphone/);
  assert.match(m.en, /rest of LiveText/i);
  // Hebrew: the same three things, with the settings path as macOS shows it
  assert.match(m.he, /מיקרופון/);
  assert.match(m.he, /כתוביות AI/);
  assert.match(m.he, /מעקב קולי/);
  assert.match(m.he, /System Settings > Privacy & Security > Microphone/);
  assert.match(m.he, /שאר/);
});

test('the reason on the toolbar badge is short', () => {
  const [he, en] = refusalMessage().why;
  assert.ok(he.length > 0 && he.length <= 24, he);
  assert.ok(en.length > 0 && en.length <= 24, en);
});

test('the controller asks this module before it gives the general message', () => {
  const ctrl = read('ai/ai-controller.js');
  assert.match(ctrl, /LtMicAccess\.refusedByMac\(err, navigator\.platform\)/);
  const html = read('control.html');
  const at = (name) => html.indexOf(`<script src="${name}"></script>`);
  assert.ok(at('ai/mic-access.js') > 0, 'control.html loads it');
  assert.ok(at('ai/mic-access.js') < at('ai/ai-controller.js'), 'before the controller');
});

test("the macOS prompt says what the access is for and what does not work without it", () => {
  const text = JSON.parse(read('package.json')).build.mac.extendInfo.NSMicrophoneUsageDescription;
  assert.match(text, /microphone/i);
  assert.match(text, /AI captions/);
  assert.match(text, /voice follow/i);
  assert.match(text, /Without it/);
  assert.match(text, /rest of LiveText/i);
});

test('Help says it too, in English and in Hebrew', () => {
  const help = read('help.html');
  assert.match(help, /<strong>On a Mac:<\/strong> macOS asks once whether LiveText may use the microphone/);
  assert.strictEqual(help.split('System Settings &gt; Privacy &amp; Security &gt; Microphone').length - 1, 2);
  assert.match(help, /<strong>ב-Mac:<\/strong> macOS שואל פעם אחת אם LiveText רשאי להשתמש במיקרופון/);
});
