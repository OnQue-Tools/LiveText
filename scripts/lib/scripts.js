'use strict';
// Letters in a script the language does not use (Latin, Common and Inherited are always fine).
const OWN = {
  he: ['Hebrew'], ar: ['Arabic'], ru: ['Cyrillic'], uk: ['Cyrillic'], hi: ['Devanagari'],
  ja: ['Han', 'Hiragana', 'Katakana'], ko: ['Hangul', 'Han'], zh: ['Han'],
};
const ALWAYS = ['Latin', 'Common', 'Inherited'];
const cache = new Map();

function allowed(code) {
  if (!cache.has(code)) {
    const names = [...ALWAYS, ...(OWN[code] || [])];
    cache.set(code, names.map((s) => new RegExp('^[\\p{Script=' + s + '}]$', 'u')));
  }
  return cache.get(code);
}

function scriptViolations(text, code) {
  const ok = allowed(code);
  const out = [];
  for (const ch of String(text || '')) {
    if (!/^\p{L}$/u.test(ch)) continue;
    if (!ok.some((re) => re.test(ch))) out.push(ch);
  }
  return out;
}

module.exports = { scriptViolations };
