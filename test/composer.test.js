'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { createComposer, cleanSegment, linesToHtml } = require('../ai/composer.js');
const { sentenceCase } = require('../ai/text-case.js');

const measure = (t) => t.length * 10;
function make(width = 1000, extra = {}) {
  const w = { v: width };
  const c = createComposer({ measure, maxWidth: () => w.v, ...extra });
  return { c, w };
}

test('the open phrase is the one not finished yet', () => {
  const { c } = make();
  assert.strictEqual(c.openPhrase(), '');
  c.final('שלום עולם', 0);
  c.partial('ועכשיו', 0);
  assert.strictEqual(c.openPhrase(), 'ועכשיו');
  c.final('ועכשיו אנחנו', 0);
  assert.strictEqual(c.openPhrase(), '');
});

test('partial then final keeps one phrase', () => {
  const { c } = make();
  c.partial('שלום', 0);
  c.partial('שלום עולם', 0);
  const out = c.final('שלום עולם', 0);
  assert.deepStrictEqual(c.lines(), ['שלום עולם']);
  assert.strictEqual(out, 'שלום עולם');
});

test('a final that differs from the last partial replaces it', () => {
  const { c } = make();
  c.partial('שלום עול', 0);
  assert.strictEqual(c.final('שלום עולם', 0), 'שלום עולם');
  assert.deepStrictEqual(c.lines(), ['שלום עולם']);
});

test('partial reports whether visible lines changed', () => {
  const { c } = make();
  assert.strictEqual(c.partial('א', 0), true);
  assert.strictEqual(c.partial('א', 0), false);
  assert.strictEqual(c.partial('..', 0), false);
});

test('phrases join with a space', () => {
  const { c } = make();
  c.final('א', 0);
  c.final('ב', 0.5);
  assert.deepStrictEqual(c.lines(), ['א ב']);
});

test('pause of 2.0 s starts a new line', () => {
  const { c } = make();
  c.final('א', 0);
  c.final('ב', 2.0);
  assert.deepStrictEqual(c.lines(), ['א', 'ב']);
});

test('pause of 1.9 s does not', () => {
  const { c } = make();
  c.final('א', 0);
  c.final('ב', 1.9);
  assert.deepStrictEqual(c.lines(), ['א ב']);
});

test('a partial opening a phrase after a long pause starts a new line, and its final keeps it there', () => {
  const { c } = make();
  c.final('א', 0);
  c.partial('ב', 3);
  assert.deepStrictEqual(c.lines(), ['א', 'ב']);
  c.final('ב', 0);
  assert.deepStrictEqual(c.lines(), ['א', 'ב']);
});

test('the very first phrase never starts an empty line', () => {
  const { c } = make();
  c.final('א', 5);
  assert.deepStrictEqual(c.lines(), ['א']);
});

test('wraps at maxWidth', () => {
  const { c } = make(80);
  c.final('אאא בבב גגג', 0);
  assert.deepStrictEqual(c.lines(), ['אאא בבב', 'גגג']);
});

test('re-wraps when width changes', () => {
  const { c, w } = make(80);
  c.final('אאא בבב גגג', 0);
  assert.deepStrictEqual(c.lines(), ['אאא בבב', 'גגג']);
  w.v = 200;
  assert.deepStrictEqual(c.lines(), ['אאא בבב גגג']);
});

test('a word wider than maxWidth gets its own line', () => {
  const { c } = make(30);
  c.final('א בבבבבב ג', 0);
  assert.deepStrictEqual(c.lines(), ['א', 'בבבבבב', 'ג']);
});

test('punctuation-only final is dropped', () => {
  const { c } = make();
  c.final('שלום', 0);
  assert.strictEqual(c.final('..', 0), null);
  assert.deepStrictEqual(c.lines(), ['שלום']);
});

test('punctuation-only final discards an open partial', () => {
  const { c } = make();
  c.final('שלום', 0);
  c.partial('עולם', 3);
  assert.strictEqual(c.final('..', 0), null);
  assert.deepStrictEqual(c.lines(), ['שלום']);
});

test('clear empties lines', () => {
  const { c } = make();
  c.final('א', 0);
  c.partial('ב', 0);
  c.clear();
  assert.deepStrictEqual(c.lines(), []);
  c.final('ג', 9);
  assert.deepStrictEqual(c.lines(), ['ג']);
});

test('bounded history', () => {
  const { c } = make(50);
  for (let i = 0; i < 10000; i++) c.final('מילה', 0);
  assert.ok(c.lines().length <= 50);
  assert.ok(c.size() <= 50 * 5, 'retained paragraph text is bounded, got ' + c.size());
});

test('bounded history across many paragraphs', () => {
  const { c } = make(50);
  for (let i = 0; i < 5000; i++) c.final('מילה', 2.5);
  assert.ok(c.lines().length <= 50);
  assert.ok(c.size() <= 50 * 5 + 10, 'got ' + c.size());
});

test('linesToHtml escapes', () => {
  assert.strictEqual(linesToHtml(['<b>x</b> & "y"']), '<div>&lt;b&gt;x&lt;/b&gt; &amp; &quot;y&quot;</div>');
  assert.strictEqual(linesToHtml(["it's"]), '<div>it&#39;s</div>');
  assert.strictEqual(linesToHtml([]), '');
});

test('cleanSegment collapses whitespace', () => {
  assert.strictEqual(cleanSegment('  א   ב '), 'א ב');
  assert.strictEqual(cleanSegment('...'), '');
});

test('replacements apply', () => {
  assert.strictEqual(
    cleanSegment('גיא זו ארץ שלום', [{ heard: 'גיא זו ארץ', shown: 'גיא זוארץ' }]),
    'גיא זוארץ שלום');
});

test('longest heard wins', () => {
  const pairs = [{ heard: 'זו', shown: 'X' }, { heard: 'זו ארץ', shown: 'זוארץ' }];
  assert.strictEqual(cleanSegment('זו ארץ', pairs), 'זוארץ');
});

test('the composer applies replacements to partials and finals', () => {
  const { c } = make(1000, { replacements: [{ heard: 'גיא', shown: 'גאי' }] });
  c.partial('שלום גיא', 0);
  assert.deepStrictEqual(c.lines(), ['שלום גאי']);
  assert.strictEqual(c.final('שלום גיא', 0), 'שלום גאי');
});

test('replacements treat heard text literally', () => {
  assert.strictEqual(cleanSegment('a.b axb [x] ג', [{ heard: 'a.b', shown: 'Q' }, { heard: '[x]', shown: 'Z' }]), 'Q axb Z ג');
});

// R15: whole words only, with up to two Hebrew prefix letters (ו ה ב כ ל מ ש) kept in front.
const KAVU = [{ heard: 'חבו', shown: 'כבו' }];

test('a correction leaves a longer word that contains heard unchanged', () => {
  assert.strictEqual(cleanSegment('חבורה', KAVU), 'חבורה');
  assert.strictEqual(cleanSegment('אחבו', KAVU), 'אחבו'); // א is not a prefix letter
});

test('a correction applies to the whole word', () => {
  assert.strictEqual(cleanSegment('חבו', KAVU), 'כבו');
  assert.strictEqual(cleanSegment('האורות חבו עכשיו', KAVU), 'האורות כבו עכשיו');
});

test('a correction keeps up to two Hebrew prefix letters', () => {
  assert.strictEqual(cleanSegment('וחבו', KAVU), 'וכבו');
  assert.strictEqual(cleanSegment('וכשחבו', KAVU), 'וכשחבו'); // three prefix letters: no match
  assert.strictEqual(cleanSegment('כשחבו', KAVU), 'כשכבו');
});

test('a multi-word heard still applies, also after a prefix', () => {
  const pairs = [{ heard: 'גיא זו ארץ', shown: 'גיא זוארץ' }];
  assert.strictEqual(cleanSegment('שלום גיא זו ארץ', pairs), 'שלום גיא זוארץ');
  assert.strictEqual(cleanSegment('וגיא זו ארץ אמר', pairs), 'וגיא זוארץ אמר');
  assert.strictEqual(cleanSegment('גיא זו ארצה', pairs), 'גיא זו ארצה');
});

test('Latin-script corrections match whole words', () => {
  const pairs = [{ heard: 'live text', shown: 'LiveText' }, { heard: 'on', shown: 'ON' }];
  assert.strictEqual(cleanSegment('live text on air', pairs), 'LiveText ON air');
  assert.strictEqual(cleanSegment('online alive texts', pairs), 'online alive texts');
});

test('an empty shown deletes only the whole word and keeps its prefix', () => {
  const pairs = [{ heard: 'אממ', shown: '' }];
  assert.strictEqual(cleanSegment('אממ אממה שלום', pairs), 'אממה שלום');
  assert.strictEqual(cleanSegment('ואממ שלום', pairs), 'ו שלום');
});

test('a heard that starts with a prefix letter still matches without a prefix', () => {
  const pairs = [{ heard: 'ברק', shown: 'Barak' }];
  assert.strictEqual(cleanSegment('ברק', pairs), 'Barak');
  assert.strictEqual(cleanSegment('וברק', pairs), 'וBarak');
  assert.strictEqual(cleanSegment('ברקים', pairs), 'ברקים');
});

test('shown text with $ is inserted literally', () => {
  assert.strictEqual(cleanSegment('מחיר חבו', [{ heard: 'חבו', shown: '$1 $&' }]), 'מחיר $1 $&');
});

const EN = { hebrewPrefixes: false, wholeWord: true };
test('corrections ignore case and show the typed form', () => {
  assert.strictEqual(cleanSegment('JOHN SMITH said', [{ heard: 'john smith', shown: 'John Smith' }], EN), 'John Smith said');
});
test('correction after sentence case shows the typed form', () => {
  const t = sentenceCase('GIANCARLO FICELLA A PERDU', 'fr');
  assert.strictEqual(cleanSegment(t, [{ heard: 'giancarlo ficella', shown: 'Giancarlo Fisichella' }], EN), 'Giancarlo Fisichella a perdu');
});
test('Hebrew prefixes only apply in Hebrew', () => {
  const r = [{ heard: 'משה', shown: 'Moshe' }];
  assert.strictEqual(cleanSegment('ולמשה', r), 'ולMoshe');
  assert.strictEqual(cleanSegment('ולמשה', r, EN), 'ולמשה');
});
test('whole words outside character-wrap languages', () => {
  assert.strictEqual(cleanSegment('Johnson', [{ heard: 'john', shown: 'Jon' }], EN), 'Johnson');
});
test('substring corrections in character-wrap languages', () => {
  assert.strictEqual(cleanSegment('我们去北京吧', [{ heard: '北京', shown: '北京市' }], { hebrewPrefixes: false, wholeWord: false }), '我们去北京市吧');
});
test('character wrapping joins phrases without spaces', () => {
  const c = createComposer({ measure: (s) => [...s].length, maxWidth: () => 4, rules: { hebrewPrefixes: false, wholeWord: false, charWrap: true } });
  c.final('我们去北京吧', 0);
  assert.deepStrictEqual(c.lines(), ['我们去北', '京吧']);
  c.final('好', 0);
  assert.deepStrictEqual(c.lines(), ['我们去北', '京吧好']);
});

test('case folding that differs from toLowerCase still inserts the typed form', () => {
  assert.strictEqual(cleanSegment('ſam here', [{ heard: 'sam', shown: 'Sam' }], EN), 'Sam here');
  assert.strictEqual(cleanSegment('ΟΔΟΣ', [{ heard: 'οδοσ', shown: 'Οδός' }], EN), 'Οδός');
  assert.strictEqual(cleanSegment('οδος', [{ heard: 'ΟΔΟΣ', shown: 'Οδός' }], EN), 'Οδός');
});
test('corrections never emit the string undefined', () => {
  const r = [{ heard: 'sam', shown: 'Sam' }, { heard: 'οδοσ', shown: 'Οδός' }, { heard: 'istanbul', shown: 'İstanbul' }];
  for (const t of ['ſam here', 'ΟΔΟΣ', 'ISTANBUL', 'İSTANBUL', 'ß']) {
    assert.ok(!cleanSegment(t, r, EN).includes('undefined'), t);
  }
});
test('character wrapping keeps Thai combining marks with their base', () => {
  const text = 'สวัสดีครับยินดีต้อนรับ';
  const seg = (s) => Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(s)).length;
  const c = createComposer({ measure: seg, maxWidth: () => 3, rules: { hebrewPrefixes: false, wholeWord: false, charWrap: true } });
  c.final(text, 0);
  const lines = c.lines();
  assert.ok(lines.length > 1);
  assert.ok(lines.every((l) => !/^\p{M}/u.test(l)));
  assert.strictEqual(lines.join(''), text);
});

test('characters whose case mapping changes letters are still corrected', () => {
  assert.strictEqual(cleanSegment('ß und', [{ heard: 'ß', shown: 'SS' }], EN), 'SS und');
  assert.strictEqual(cleanSegment('ısı var', [{ heard: 'ısı', shown: 'Isi' }], EN), 'Isi var');
  assert.strictEqual(cleanSegment('ı', [{ heard: 'ı', shown: 'Y' }], EN), 'Y');
});
test('dotless i does not match a plain I', () => {
  assert.strictEqual(cleanSegment('Istanbul', [{ heard: 'ıstanbul', shown: 'X' }], EN), 'Istanbul');
});
