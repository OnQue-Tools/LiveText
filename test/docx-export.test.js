'use strict';
// The Word file: Hebrew lines start from the right, English lines from the left. Until 1.1.3 every
// line had right alignment inside a right-to-left paragraph, which Word shows on the left.
// The run split below was checked in Word against Chrome's layout of the same lines (2026-12-18).
const test = require('node:test');
const assert = require('node:assert');
const JSZip = require('jszip');
const { paragraphs, buildDocx } = require('../docx-export.js');

const runs = (p) => p.runs.map((r) => [r.text, r.rtl]);

test('a Hebrew line is right-to-left, with the time first and the words marked right-to-left', () => {
  const [p] = paragraphs('[14:32:10] שלום עולם, זה ניסיון');
  assert.strictEqual(p.rtl, true);
  assert.deepStrictEqual(runs(p), [['[14:32:10]', false], [' ', true], ['שלום עולם, זה ניסיון', true]]);
});
test('an English line is left-to-right, in one piece', () => {
  const [p] = paragraphs('[14:32:13] (AI: Hebrew · ivrit.ai Light)');
  assert.strictEqual(p.rtl, false);
  assert.deepStrictEqual(runs(p), [['[14:32:13] (AI: Hebrew · ivrit.ai Light)', false]]);
});
test('"(hidden)" before a Hebrew phrase keeps the line right-to-left and stays after the time', () => {
  const [p] = paragraphs('[14:32:12] (hidden) טקסט שנאמר');
  assert.strictEqual(p.rtl, true);
  assert.deepStrictEqual(runs(p), [['[14:32:12]', false], [' ', true], ['(hidden)', false], [' טקסט שנאמר', true]]);
});
test('English words inside Hebrew stay left-to-right, with their own brackets', () => {
  assert.deepStrictEqual(runs(paragraphs('שלום (Google) עולם')[0]),
    [['שלום ', true], ['(Google)', false], [' עולם', true]]);
  assert.deepStrictEqual(runs(paragraphs('דיברנו על New York City ועל תל אביב.')[0]),
    [['דיברנו על ', true], ['New York City', false], [' ועל תל אביב.', true]]);
  assert.deepStrictEqual(runs(paragraphs('ביקרתי ב-Microsoft.')[0]),
    [['ביקרתי ב-', true], ['Microsoft', false], ['.', true]]);
});
test('a bracket that opens on Hebrew is not taken by an English word', () => {
  assert.deepStrictEqual(runs(paragraphs('(כולל Google) סוף')[0]),
    [['(כולל ', true], ['Google', false], [') סוף', true]]);
});
test('an English line that quotes a Hebrew word stays left-to-right', () => {
  assert.strictEqual(paragraphs('The speaker said שלום to everyone.')[0].rtl, false);
});
test('a line without letters follows the line before it', () => {
  const ps = paragraphs('[10:00:01] שלום\n[10:00:02] 2025\n\nHello\n42');
  assert.deepStrictEqual(ps.map((p) => p.rtl), [true, true, true, false, false]);
});
test('Arabic is right-to-left too', () => {
  assert.strictEqual(paragraphs('[10:00:01] مرحبا بكم')[0].rtl, true);
});

async function documentXml(content) {
  const zip = await JSZip.loadAsync(await buildDocx(content));
  return zip.file('word/document.xml').async('string');
}
const paraXml = (xml) => xml.match(/<w:p>.*?<\/w:p>|<w:p [^>]*>.*?<\/w:p>/gs);

test('in the Word file a Hebrew paragraph is right-to-left and is not pushed to the left', async () => {
  const [he, en] = paraXml(await documentXml('[14:32:10] שלום עולם\nHello world'));
  assert.match(he, /<w:bidi\/>/);
  assert.doesNotMatch(he, /<w:jc /, 'Word puts a right-to-left paragraph with right alignment on the left');
  assert.match(he, /<w:rtl\/>.*שלום עולם/s);
  assert.doesNotMatch(en, /<w:bidi\/>|<w:rtl\/>|<w:jc /);
  assert.match(en, /Hello world/);
});
test('the Word file keeps every line, in order', async () => {
  const lines = Array.from({ length: 400 }, (_, i) => `[10:${String(i % 60).padStart(2, '0')}:00] משפט מספר ${i + 1}`);
  const xml = await documentXml(lines.join('\n'));
  assert.strictEqual(paraXml(xml).length, 400);
  const order = [...xml.matchAll(/משפט מספר (\d+)/g)].map((m) => Number(m[1]));
  assert.deepStrictEqual(order, lines.map((_, i) => i + 1));
});
