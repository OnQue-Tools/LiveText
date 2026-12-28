'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isMacPlatform, modKey, shortcutKey, label, relabel } = require('../mac-keys.js');

// Just enough of a page for relabel: elements with attributes and children, and text nodes.
function el(tagName, attrs = {}, ...children) {
  return {
    nodeType: 1, tagName: tagName.toUpperCase(), attrs: { ...attrs }, childNodes: children,
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; },
    setAttribute(n, v) { this.attrs[n] = String(v); },
    get textContent() { return this.childNodes.map((c) => c.nodeValue ?? c.textContent).join(''); },
  };
}
function text(s) { return { nodeType: 3, nodeValue: s }; }

test('a Mac is recognised from navigator.platform', () => {
  assert.strictEqual(isMacPlatform('MacIntel'), true);
  assert.strictEqual(isMacPlatform('Win32'), false);
  assert.strictEqual(isMacPlatform('Linux x86_64'), false);
  assert.strictEqual(isMacPlatform(undefined), false);
});

test('Cmd does what Ctrl does on a Mac, and only there', () => {
  assert.strictEqual(modKey({ ctrlKey: true }, false), true);
  assert.strictEqual(modKey({ metaKey: true }, false), false, 'the Windows key is not Ctrl');
  assert.strictEqual(modKey({ metaKey: true }, true), true);
  assert.strictEqual(modKey({ ctrlKey: true }, true), true, 'Ctrl still works on a Mac');
  assert.strictEqual(modKey({}, true), false);
});

test('Option+digit or letter is read by the physical key on a Mac', () => {
  assert.strictEqual(shortcutKey({ altKey: true, key: '¡', code: 'Digit1' }, true), '1');
  assert.strictEqual(shortcutKey({ altKey: true, key: 'µ', code: 'KeyM' }, true), 'M');
  assert.strictEqual(shortcutKey({ altKey: true, key: 'ArrowUp', code: 'ArrowUp' }, true), 'ArrowUp');
  assert.strictEqual(shortcutKey({ altKey: false, key: 'b', code: 'KeyB' }, true), 'b');
  assert.strictEqual(shortcutKey({ altKey: true, key: '1', code: 'Digit1' }, false), '1');
  assert.strictEqual(shortcutKey({ altKey: true, key: 'ש', code: 'KeyA' }, false), 'ש', 'unchanged off a Mac');
});

test('shortcut labels say ⌘ and ⌥ on a Mac', () => {
  assert.strictEqual(label('Ctrl+Enter', true), '⌘+Enter');
  assert.strictEqual(label('Bold (Ctrl+B)', true), 'Bold (⌘+B)');
  assert.strictEqual(label('Shortcut: Alt+1–9.', true), 'Shortcut: ⌥+1–9.');
  assert.strictEqual(label('Ctrl+Enter', false), 'Ctrl+Enter');
  assert.strictEqual(label('Control room', true), 'Control room', 'only the whole word');
});

test('relabel rewrites titles and text, but never what the user typed', () => {
  const btn = el('button', { title: 'Bold (Ctrl+B)' }, text('B'));
  const tip = el('kbd', {}, text('Ctrl+M'));
  const editor = el('div', { contenteditable: 'true' }, text('Press Ctrl now'));
  const field = el('textarea', {}, text('Ctrl in a note'));
  const doc = { body: el('body', {}, btn, el('p', {}, tip), editor, field) };

  relabel(doc, false);
  assert.strictEqual(btn.getAttribute('title'), 'Bold (Ctrl+B)', 'nothing changes off a Mac');

  relabel(doc, true);
  assert.strictEqual(btn.getAttribute('title'), 'Bold (⌘+B)');
  assert.strictEqual(tip.textContent, '⌘+M');
  assert.strictEqual(editor.textContent, 'Press Ctrl now');
  assert.strictEqual(field.textContent, 'Ctrl in a note');
});
