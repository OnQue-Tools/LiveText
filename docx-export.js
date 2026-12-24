'use strict';
// The Word file of an export: one paragraph per line. A line whose first letter is Hebrew or Arabic
// is a right-to-left paragraph with no alignment value (Word then starts it on the right). Its words
// are marked right-to-left, except the time stamp, "(hidden)" and English words, which Word must keep
// left-to-right or it reverses their brackets. The other lines are left-to-right, as typed.
const RTL_LETTER = /[\p{Script=Hebrew}\p{Script=Arabic}]/u;
const LETTER = /\p{L}/u;
const L = '(?:(?![\\p{Script=Hebrew}\\p{Script=Arabic}])\\p{L})';
const LATIN_WORDS = `${L}(?:${L}|\\p{N})*(?:[ .'\\u2019-](?:${L}|\\p{N})+)*`;
const LTR_PIECE = new RegExp(`\\(${LATIN_WORDS}\\)|${LATIN_WORDS}`, 'gu');
const STAMP = /^(\[[\d:]+\])( )(.*)$/s;
const FONT = 'Frank Ruhl Libre';

// null when the text has no letters
function isRtl(text) {
  const first = text.replace(/^\(hidden\) /, '').match(LETTER);
  return first ? RTL_LETTER.test(first[0]) : null;
}

function rtlRuns(line) {
  const out = [];
  let body = line;
  const m = line.match(STAMP);
  if (m) { out.push({ text: m[1], rtl: false }, { text: ' ', rtl: true }); body = m[3]; }
  let at = 0;
  for (const hit of body.matchAll(LTR_PIECE)) {
    if (hit.index > at) out.push({ text: body.slice(at, hit.index), rtl: true });
    out.push({ text: hit[0], rtl: false });
    at = hit.index + hit[0].length;
  }
  if (at < body.length) out.push({ text: body.slice(at), rtl: true });
  return out;
}

function paragraphs(content) {
  let rtl = false;
  return content.split('\n').map((line) => {
    const own = isRtl(line.replace(STAMP, '$3'));
    if (own !== null) rtl = own;
    return { rtl, runs: rtl ? rtlRuns(line) : [{ text: line, rtl: false }] };
  });
}

async function buildDocx(content, docx = require('docx')) {
  const { Document, Packer, Paragraph, TextRun } = docx;
  const children = paragraphs(content).map((p) => new Paragraph({
    bidirectional: p.rtl || undefined,
    children: p.runs.map((r) => new TextRun({ text: r.text, rightToLeft: r.rtl || undefined, font: { name: FONT } })),
  }));
  const doc = new Document({ title: 'LiveText Session Export', sections: [{ children }] });
  return Packer.toBuffer(doc);
}

module.exports = { paragraphs, buildDocx };
