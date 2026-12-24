'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { isAllowedExternal } = require('../ai/external-links');

test('model and licence pages open', () => {
  ['https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b', 'https://openmdw.ai/license/1-1/',
   'https://www.apache.org/licenses/LICENSE-2.0', 'https://creativecommons.org/licenses/by/4.0/', 'https://onque.io/']
    .forEach((u) => assert.ok(isAllowedExternal(u), u));
});
test('look-alikes and file links do not', () => {
  ['https://huggingface.co.evil.com/a/b', 'https://huggingface.co/a/b/resolve/main/x.onnx', 'http://huggingface.co/a/b', 'https://example.com/']
    .forEach((u) => assert.ok(!isAllowedExternal(u), u));
});
test('non-strings and the existing Soniox entries', () => {
  assert.ok(!isAllowedExternal(undefined));
  assert.ok(isAllowedExternal('https://console.soniox.com/'));
  assert.ok(isAllowedExternal('https://soniox.com/pricing'));
  assert.ok(!isAllowedExternal('https://onque.io.evil.com/'));
});
