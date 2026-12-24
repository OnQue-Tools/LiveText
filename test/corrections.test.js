'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseCorrections } = require('../ai/corrections.js');
const { cleanSegment } = require('../ai/composer.js');

test('parses one heard → shown pair per line', () => {
  assert.deepStrictEqual(parseCorrections('גיא זו ארץ → גיא זוארץ\nאלקטרה מוטורז → אלקטרה מוטורס'), [
    { heard: 'גיא זו ארץ', shown: 'גיא זוארץ' },
    { heard: 'אלקטרה מוטורז', shown: 'אלקטרה מוטורס' },
  ]);
});

test('accepts -> and => as the separator', () => {
  assert.deepStrictEqual(parseCorrections('a -> b\nc => d\ne→f'), [
    { heard: 'a', shown: 'b' },
    { heard: 'c', shown: 'd' },
    { heard: 'e', shown: 'f' },
  ]);
});

test('accepts ← (heard first in logical order, as typed in RTL)', () => {
  assert.deepStrictEqual(parseCorrections('גיא זו ארץ ← גיא זוארץ\nאלקטרה מוטורז←אלקטרה מוטורס'), [
    { heard: 'גיא זו ארץ', shown: 'גיא זוארץ' },
    { heard: 'אלקטרה מוטורז', shown: 'אלקטרה מוטורס' },
  ]);
});

test('trims both sides and collapses internal whitespace', () => {
  assert.deepStrictEqual(parseCorrections('  גיא   זו \t ארץ   →   גיא  זוארץ  '), [
    { heard: 'גיא זו ארץ', shown: 'גיא זוארץ' },
  ]);
});

test('ignores blank lines, lines without a separator and lines with an empty heard', () => {
  assert.deepStrictEqual(parseCorrections('\nגיא זוארץ\n   \n → משהו\n-> x\nא → ב\n'), [
    { heard: 'א', shown: 'ב' },
  ]);
});

test('splits at the first separator and keeps an empty shown', () => {
  assert.deepStrictEqual(parseCorrections('a -> b -> c\nאממ →'), [
    { heard: 'a', shown: 'b -> c' },
    { heard: 'אממ', shown: '' },
  ]);
});

test('handles CRLF line endings and empty input', () => {
  assert.deepStrictEqual(parseCorrections('a → b\r\nc → d\r\n'), [
    { heard: 'a', shown: 'b' },
    { heard: 'c', shown: 'd' },
  ]);
  assert.deepStrictEqual(parseCorrections(''), []);
  assert.deepStrictEqual(parseCorrections(null), []);
});

test('parsed pairs match engine text the way cleanSegment normalises it', () => {
  const pairs = parseCorrections('גיא   זו  ארץ  ->  גיא זוארץ');
  assert.strictEqual(cleanSegment('אמר  גיא זו   ארץ היום', pairs), 'אמר גיא זוארץ היום');
});
