'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { bpeVocabFromTokens, hotwordsText } = require('../ai/hotwords');

test('bpeVocabFromTokens writes piece<TAB>-id and skips special tokens', () => {
  assert.strictEqual(
    bpeVocabFromTokens('<blk> 0\n<sos/eos> 1\n<unk> 2\nS 3\n▁ה 4\n'),
    'S\t-3\n▁ה\t-4\n'
  );
});

test('hotwordsText trims, drops empties and duplicates', () => {
  assert.strictEqual(hotwordsText([' גיא זוארץ ', '', 'דנה', 'דנה']), 'גיא זוארץ\nדנה\n');
});
