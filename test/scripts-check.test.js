'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { scriptViolations } = require('../scripts/lib/scripts');

test('Latin and own script are fine', () => { assert.deepStrictEqual(scriptViolations('शहर Google में', 'hi'), []); });
test('a foreign script is a violation', () => { assert.deepStrictEqual(scriptViolations('北京 ออ', 'zh'), ['อ', 'อ']); });
test('Japanese and Korean own scripts, digits and punctuation', () => {
  assert.deepStrictEqual(scriptViolations('日本語のカタカナ ひらがな 123, ー', 'ja'), []);
  assert.deepStrictEqual(scriptViolations('한국어 韓國', 'ko'), []);
  assert.deepStrictEqual(scriptViolations('привет', 'en'), ['п', 'р', 'и', 'в', 'е', 'т']);
  assert.deepStrictEqual(scriptViolations('שלום', 'ru'), ['ש', 'ל', 'ו', 'ם']);
});
