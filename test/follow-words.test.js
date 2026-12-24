const test = require('node:test');
const assert = require('node:assert');
const W = require('../ai/follow-words');

const text = (v) => ({ nodeType: 3, nodeName: '#text', nodeValue: v, childNodes: [] });
const el = (name, ...kids) => ({ nodeType: 1, nodeName: name, childNodes: kids });

test('normalize strips nikud, punctuation and final letters', () => {
  assert.strictEqual(W.normalize('שָׁלוֹם'), 'שלומ');
  assert.strictEqual(W.normalize('צה"ל'), 'צהל');
  assert.strictEqual(W.normalize('Café'), 'cafe');
  assert.strictEqual(W.normalize('مَرْحَبًا'), 'مرحبا');
});

test('normalize strips format characters (RLM, LRM, ZWJ, soft hyphen)', () => {
  assert.deepStrictEqual(W.tokenize('שלום‏ עולם').map((x) => x.norm), ['שלומ', 'עולמ']);
  assert.strictEqual(W.normalize('abc‎def'), 'abcdef');
  assert.strictEqual(W.normalize('אב‍ג'), 'אבג');
  assert.strictEqual(W.normalize('pro­gram'), 'program');
  assert.strictEqual(W.similarity(W.normalize('על‏'), W.normalize('על')), 1);
});

test('tokenize keeps word-like segments with source offsets', () => {
  const t = W.tokenize('שלום, עולם! LiveText');
  assert.deepStrictEqual(t.map((x) => x.norm), ['שלומ', 'עולמ', 'livetext']);
  assert.deepStrictEqual([t[1].start, t[1].end], [6, 10]);
});

test('tokenize splits unspaced Chinese into several words', () => {
  const t = W.tokenize('今天天气很好');
  assert.ok(t.length >= 2);
  assert.strictEqual(t.map((x) => x.norm).join(''), '今天天气很好');
});

test('similarity: exact, Hebrew prefix, fuzzy, short words exact only', () => {
  assert.strictEqual(W.similarity('שלומ', 'שלומ'), 1);
  assert.strictEqual(W.similarity('והבית', 'הבית'), 0.85);
  assert.strictEqual(W.similarity('house', 'mouse'), 0.8);
  assert.strictEqual(W.similarity('cat', 'dog'), 0);
  assert.strictEqual(W.similarity('ab', 'ac'), 0);
  assert.strictEqual(W.similarity('ab', 'ab'), 1);
});

test('domWords joins a word split across elements and separates blocks', () => {
  const root = el('DIV', el('P', el('B', text('He')), text('llo world')), el('P', text('next')),
    el('P', text('one'), el('BR'), text('two')), el('P', text('x'), el('SPAN'), text('y')));
  const words = W.domWords(root);
  assert.deepStrictEqual(words.map((w) => w.norm), ['hello', 'world', 'next', 'one', 'two', 'xy']);
  assert.strictEqual(words[0].ranges.length, 2);
  assert.deepStrictEqual(words[0].ranges.map((r) => [r.node.nodeValue, r.start, r.end]), [['He', 0, 2], ['llo world', 0, 3]]);
});

test('domWords skips marker text so control and output count the same words', () => {
  const marker = { ...el('SPAN', text('⚑intro')), className: 'livetext-marker' };
  const withMarker = W.domWords(el('P', text('good '), marker, text('evening all')));
  const anchorOnly = W.domWords(el('P', text('good '), el('SPAN'), text('evening all')));
  assert.deepStrictEqual(withMarker.map((w) => w.norm), ['good', 'evening', 'all']);
  assert.deepStrictEqual(withMarker.map((w) => w.norm), anchorOnly.map((w) => w.norm));
});
