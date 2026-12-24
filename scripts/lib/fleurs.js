'use strict';
// FLEURS (google/fleurs) language codes for the app's language codes, and the languages scored by
// character error rate (they write no spaces between words).
const { CHAR_SCORED } = require('../../ai/languages');

const FLEURS = {
  he: 'he_il', en: 'en_us', es: 'es_419', fr: 'fr_fr', de: 'de_de', it: 'it_it', pt: 'pt_br', nl: 'nl_nl',
  ru: 'ru_ru', ar: 'ar_eg', ko: 'ko_kr', ja: 'ja_jp', zh: 'cmn_hans_cn', tr: 'tr_tr', uk: 'uk_ua', vi: 'vi_vn', hi: 'hi_in',
};
const CER_LANGS = CHAR_SCORED; // shared with the panel's score unit (ai/languages.js)

// First n rows of a FLEURS test.tsv (columns: id, file, raw, normalised, ...) that have a transcript.
function parseTsv(text, n) {
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    if (rows.length >= n) break;
    const c = line.split('\t');
    if (c.length < 4) continue;
    const file = c[1].trim();
    const raw = c[2].trim();
    const norm = c[3].trim();
    if (!file || !raw || !norm) continue;
    rows.push({ file, raw, norm });
  }
  return rows;
}

module.exports = { FLEURS, CER_LANGS, parseTsv };
