'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { sentenceCase } = require('../ai/text-case.js');

test('sentence case', () => {
  assert.strictEqual(sentenceCase('GIANCARLO FICELLA A PERDU LE CONTRÔLE', 'fr'), 'Giancarlo ficella a perdu le contrôle');
  assert.strictEqual(sentenceCase('I THINK I AM HERE', 'en'), 'I think I am here');
  assert.strictEqual(sentenceCase("WELL I'M SURE", 'en'), "Well I'm sure");
  assert.strictEqual(sentenceCase('привет мир', 'ru'), 'Привет мир');
  assert.strictEqual(sentenceCase('', 'en'), '');
});
test('lone i is only capitalised in English', () => {
  assert.strictEqual(sentenceCase('HE SAID I', 'fr'), 'He said i');
});
test('survives an invalid language tag', () => {
  assert.strictEqual(sentenceCase('HELLO', 'not a tag!'), 'Hello');
});
