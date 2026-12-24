'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { normalizeHebrew, wordErrorRate } = require('../scripts/lib/wer');

test('normalizeHebrew strips nikud and punctuation', () => {
  assert.deepStrictEqual(normalizeHebrew('שָׁלוֹם, עוֹלָם.'), ['שלום', 'עולם']);
});

test('identical text has WER 0', () => {
  assert.strictEqual(wordErrorRate('א ב ג ד', 'א ב ג ד').wer, 0);
});

test('split word counts as two errors', () => {
  assert.deepStrictEqual(wordErrorRate('גיא זוארץ', 'גיא זו ארץ'), { errors: 2, words: 2, wer: 1 });
});

test('empty hypothesis counts every reference word as an error', () => {
  assert.strictEqual(wordErrorRate('א ב', '').errors, 2);
});
