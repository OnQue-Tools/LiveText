'use strict';
// "Export Word & Quit" after AI captions. The editor then holds only the last 50 lines, so a long
// session lost everything before them (reported 2026-12-17: an hour spoken, 5 minutes in the file).
const test = require('node:test');
const assert = require('node:assert');
const { wordText } = require('../quit-export.js');

const START = '[10:00:00] (AI: Hebrew · ivrit.ai Light)';

test('after AI captions the whole session log is exported, not the last lines in the editor', () => {
  const log = [START, '[10:00:05] שלום לכולם', '[10:00:09] ברוכים הבאים', '[11:00:00] תודה רבה'];
  assert.strictEqual(wordText({ log, text: 'הבאים תודה\nרבה' }), log.join('\n'));
});
test('the phrase being spoken at that moment is kept', () => {
  const log = [START, '[10:00:05] שלום לכולם'];
  assert.strictEqual(wordText({ log, phrase: 'ועכשיו אנחנו', text: 'שלום לכולם ועכשיו\nאנחנו' }), [...log, 'ועכשיו אנחנו'].join('\n'));
});
test('phrases said while the output was hidden do not bring the editor text in a second time', () => {
  const log = [START, '[10:00:05] שלום לכולם', '[10:00:09] (hidden) ברוכים הבאים'];
  assert.strictEqual(wordText({ log, text: 'שלום לכולם ברוכים\nהבאים' }), log.join('\n'));
});
test('languages written without spaces are recognised too', () => {
  const log = [START, '[10:00:05] 你好世界', '[10:00:09] 再见'];
  assert.strictEqual(wordText({ log, text: '你好世\n界再见' }), log.join('\n'));
});
test('text the operator corrected or added in the editor follows the log', () => {
  const log = [START, '[10:00:05] שלום לקולם'];
  assert.strictEqual(wordText({ log, text: 'שלום לכולם' }), log.join('\n') + '\n\nשלום לכולם');
});
test('without AI captions it is the text in the editor, as before', () => {
  assert.strictEqual(wordText({ log: ['[10:00:05] שורה', '[10:00:09] שורה שנייה'], text: 'שורה\nשנייה' }), 'שורה\nשנייה');
  assert.strictEqual(wordText({ log: [], text: 'תסריט' }), 'תסריט');
});
test('nothing said and nothing typed is nothing to export', () => {
  assert.strictEqual(wordText({ log: [START], text: '' }), '');
  assert.strictEqual(wordText({ log: [], text: '' }), '');
});
