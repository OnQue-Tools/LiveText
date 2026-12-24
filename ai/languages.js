'use strict';
// Built-in language catalogue: the 60 Soniox languages, so the picker works before the model
// list has ever been fetched. UMD: module.exports in Node, globalThis.LtLanguages in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtLanguages = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const RTL = new Set(['ar', 'fa', 'he', 'ur']);
  const CHAR_WRAP = new Set(['ja', 'th', 'zh']);
  // Languages whose test score counts wrong characters, not words (the evaluator's character
  // error rate). The one definition: scripts/lib/fleurs.js reads it too.
  const CHAR_SCORED = Object.freeze(['ja', 'ko', 'zh']);

  // [code, endonym (CLDR, own script), English name]
  const RAW = [
    ['af', 'Afrikaans', 'Afrikaans'], ['sq', 'shqip', 'Albanian'], ['ar', 'العربية', 'Arabic'],
    ['az', 'azərbaycan', 'Azerbaijani'], ['eu', 'euskara', 'Basque'], ['be', 'беларуская', 'Belarusian'],
    ['bn', 'বাংলা', 'Bengali'], ['bs', 'bosanski', 'Bosnian'], ['bg', 'български', 'Bulgarian'],
    ['ca', 'català', 'Catalan'], ['zh', '中文', 'Chinese'], ['hr', 'hrvatski', 'Croatian'],
    ['cs', 'čeština', 'Czech'], ['da', 'dansk', 'Danish'], ['nl', 'Nederlands', 'Dutch'],
    ['en', 'English', 'English'], ['et', 'eesti', 'Estonian'], ['fi', 'suomi', 'Finnish'],
    ['fr', 'français', 'French'], ['gl', 'galego', 'Galician'], ['de', 'Deutsch', 'German'],
    ['el', 'Ελληνικά', 'Greek'], ['gu', 'ગુજરાતી', 'Gujarati'], ['he', 'עברית', 'Hebrew'],
    ['hi', 'हिन्दी', 'Hindi'], ['hu', 'magyar', 'Hungarian'], ['id', 'Indonesia', 'Indonesian'],
    ['it', 'italiano', 'Italian'], ['ja', '日本語', 'Japanese'], ['kn', 'ಕನ್ನಡ', 'Kannada'],
    ['kk', 'қазақ тілі', 'Kazakh'], ['ko', '한국어', 'Korean'], ['lv', 'latviešu', 'Latvian'],
    ['lt', 'lietuvių', 'Lithuanian'], ['mk', 'македонски', 'Macedonian'], ['ms', 'Bahasa Melayu', 'Malay'],
    ['ml', 'മലയാളം', 'Malayalam'], ['mr', 'मराठी', 'Marathi'], ['no', 'norsk', 'Norwegian'],
    ['fa', 'فارسی', 'Persian'], ['pl', 'polski', 'Polish'], ['pt', 'português', 'Portuguese'],
    ['pa', 'ਪੰਜਾਬੀ', 'Punjabi'], ['ro', 'română', 'Romanian'], ['ru', 'русский', 'Russian'],
    ['sr', 'српски', 'Serbian'], ['sk', 'slovenčina', 'Slovak'], ['sl', 'slovenščina', 'Slovenian'],
    ['es', 'español', 'Spanish'], ['sw', 'Kiswahili', 'Swahili'], ['sv', 'svenska', 'Swedish'],
    ['tl', 'Tagalog', 'Tagalog'], ['ta', 'தமிழ்', 'Tamil'], ['te', 'తెలుగు', 'Telugu'],
    ['th', 'ไทย', 'Thai'], ['tr', 'Türkçe', 'Turkish'], ['uk', 'українська', 'Ukrainian'],
    ['ur', 'اردو', 'Urdu'], ['vi', 'Tiếng Việt', 'Vietnamese'], ['cy', 'Cymraeg', 'Welsh'],
  ];

  const LANGUAGES = RAW.map(([code, name, english]) => ({
    code,
    name,
    english,
    dir: RTL.has(code) ? 'rtl' : 'ltr',
    charWrap: CHAR_WRAP.has(code),
    soniox: true,
  }));

  // Text rules for a language code. Unknown codes get the plain left-to-right word rules.
  function rulesFor(code, catalogue) {
    const list = catalogue || LANGUAGES;
    const lang = list.find((l) => l.code === code);
    const charWrap = !!(lang && lang.charWrap);
    return {
      dir: lang && lang.dir === 'rtl' ? 'rtl' : 'ltr',
      charWrap,
      hebrewPrefixes: code === 'he',
      wholeWord: !charWrap,
    };
  }

  // Entries from the list replace built-in ones with the same code; new codes are appended.
  function mergeLanguages(builtin, fromList) {
    const byCode = new Map();
    for (const l of builtin || []) byCode.set(l.code, l);
    for (const l of fromList || []) if (l && l.code) byCode.set(l.code, l);
    return Array.from(byCode.values()).sort((a, b) => String(a.english).localeCompare(String(b.english)));
  }

  function displayName(lang) {
    return lang.name === lang.english ? lang.english : lang.name + ' / ' + lang.english;
  }

  // What a language's test score counts: 'characters' or 'words'.
  const scoreUnit = (code) => (CHAR_SCORED.includes(code) ? 'characters' : 'words');

  return { LANGUAGES, CHAR_SCORED, rulesFor, mergeLanguages, displayName, scoreUnit };
});
