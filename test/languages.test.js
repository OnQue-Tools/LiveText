'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { LANGUAGES, rulesFor, mergeLanguages, displayName } = require('../ai/languages.js');

test('catalogue holds the 60 Soniox languages', () => {
  assert.strictEqual(LANGUAGES.length, 60);
  assert.ok(LANGUAGES.every((l) => l.soniox && /^[a-z]{2}$/.test(l.code) && l.name && l.english));
  assert.strictEqual(new Set(LANGUAGES.map((l) => l.code)).size, 60);
});
test('right-to-left and character-wrap sets', () => {
  assert.deepStrictEqual(LANGUAGES.filter((l) => l.dir === 'rtl').map((l) => l.code).sort(), ['ar', 'fa', 'he', 'ur']);
  assert.deepStrictEqual(LANGUAGES.filter((l) => l.charWrap).map((l) => l.code).sort(), ['ja', 'th', 'zh']);
});
test('character-scored languages: one definition shared with the evaluator', () => {
  const { CHAR_SCORED, scoreUnit } = require('../ai/languages.js');
  assert.deepStrictEqual(Array.from(CHAR_SCORED).sort(), ['ja', 'ko', 'zh']);
  assert.strictEqual(require('../scripts/lib/fleurs.js').CER_LANGS, CHAR_SCORED);
  assert.deepStrictEqual(['ja', 'ko', 'zh', 'th', 'he', 'xx'].map(scoreUnit),
    ['characters', 'characters', 'characters', 'words', 'words', 'words']);
});
test('rules per language', () => {
  assert.deepStrictEqual(rulesFor('he'), { dir: 'rtl', charWrap: false, hebrewPrefixes: true, wholeWord: true });
  assert.deepStrictEqual(rulesFor('zh'), { dir: 'ltr', charWrap: true, hebrewPrefixes: false, wholeWord: false });
  assert.deepStrictEqual(rulesFor('xx'), { dir: 'ltr', charWrap: false, hebrewPrefixes: false, wholeWord: true });
});
test('list entries override and extend the built-in catalogue', () => {
  const m = mergeLanguages(LANGUAGES, [{ code: 'he', name: 'עברית', english: 'Hebrew (list)', dir: 'rtl', charWrap: false, soniox: true },
    { code: 'yi', name: 'ייִדיש', english: 'Yiddish', dir: 'rtl', charWrap: false, soniox: false }]);
  assert.strictEqual(m.length, 61);
  assert.strictEqual(m.find((l) => l.code === 'he').english, 'Hebrew (list)');
  const eng = m.map((l) => l.english);
  assert.deepStrictEqual(eng, eng.slice().sort((a, b) => a.localeCompare(b)));
  assert.strictEqual(LANGUAGES.length, 60);
});
test('display name joins endonym and English name', () => {
  assert.strictEqual(displayName({ name: 'Français', english: 'French' }), 'Français / French');
  assert.strictEqual(displayName({ name: 'English', english: 'English' }), 'English');
});
