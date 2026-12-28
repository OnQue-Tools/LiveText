'use strict';
// The support links in the About window: the donation link, the page for requests and problems, and
// the support address. They live only in About, say the same as the support card on onque.io in every
// interface language, and open nothing until they are clicked.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const links = require('../about-links');
const { isAllowedExternal } = require('../ai/external-links');

// The languages of the control window's language list
const appLanguages = () => {
  const m = /const supported = \[([^\]]+)\]/.exec(read('control.js'));
  assert.ok(m, 'the language list in control.js');
  return m[1].split(',').map((s) => s.trim().replace(/'/g, ''));
};

test('the links lead to Ko-fi, to the GitHub issues page and to the support address', () => {
  assert.strictEqual(links.DONATE_URL, 'https://ko-fi.com/emmanuelferron');
  assert.strictEqual(links.ISSUES_URL, 'https://github.com/OnQue-Tools/LiveText/issues');
  assert.strictEqual(links.SUPPORT_MAIL, 'support@onque.io');
  assert.strictEqual(links.MAIL_URL, 'mailto:support@onque.io');
});

test('every interface language has the three texts', () => {
  const langs = appLanguages();
  assert.strictEqual(langs.length, 8);
  assert.deepStrictEqual(Object.keys(links.TEXT).sort(), [...langs].sort());
  for (const lang of langs) {
    const t = links.aboutText(lang);
    for (const key of ['line', 'donate', 'request']) assert.ok(typeof t[key] === 'string' && t[key].trim().length > 5, `${lang}.${key}`);
  }
});

test('the wording is the support card of onque.io', () => {
  assert.strictEqual(links.aboutText('en').line, 'Free to use. If it saved your show, help me build the next one.');
  assert.strictEqual(links.aboutText('en').donate, 'Support these tools');
  assert.strictEqual(links.aboutText('en').request, 'Request a feature or report a problem');
  assert.strictEqual(links.aboutText('he').donate, 'לתמוך בכלים האלה');
  assert.strictEqual(links.aboutText('de').line, 'Kostenlos. Wenn es deine Show gerettet hat, hilf mir, das nächste Tool zu bauen.');
});

test('an unknown language reads English', () => {
  assert.strictEqual(links.aboutText('xx'), links.TEXT.en);
  assert.strictEqual(links.aboutText(undefined), links.TEXT.en);
});

test('the app may open these three links, and no look-alike', () => {
  for (const u of [links.DONATE_URL, links.ISSUES_URL, links.MAIL_URL]) assert.ok(isAllowedExternal(u), u);
  for (const u of ['https://ko-fi.com/someoneelse', 'https://ko-fi.com/emmanuelferron/shop', 'https://ko-fi.com.evil.com/emmanuelferron',
    'http://ko-fi.com/emmanuelferron', 'https://github.com/OnQue-Tools/LiveText.evil/issues', 'https://github.com/Other/LiveText/issues',
    'https://github.com/OnQue-Tools/LiveText/issues/../../../x', 'mailto:someone@example.com', 'mailto:support@onque.io?bcc=x@example.com']) {
    assert.ok(!isAllowedExternal(u), u);
  }
});

test('about.html holds the three links, none with an address of its own', () => {
  const html = read('about.html');
  for (const id of ['donate-link', 'issues-link', 'mail-link']) {
    const tag = new RegExp(`<a\\b[^>]*\\bid="${id}"[^>]*>`).exec(html);
    assert.ok(tag, `${id} is in about.html`);
    assert.ok(/\bhref="#"/.test(tag[0]), `${id} has href="#": it opens only through the click handler`);
  }
  assert.ok(/id="support-line"/.test(html), 'the support line');
  assert.ok(html.indexOf('about-links.js') > 0 && html.indexOf('about-links.js') < html.indexOf('"about.js"'), 'about-links.js loads before about.js');
  assert.ok(/connect-src 'none'/.test(html), 'the About window still makes no network calls of its own');
});

// about.js run against a stand-in page
function runAbout({ lang, electronAPI = true } = {}) {
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, textContent: '', dir: '', handlers: {}, addEventListener(type, fn) { this.handlers[type] = fn; } });
  const opened = [];
  const win = {};
  if (electronAPI) win.electronAPI = { openExternal: (u) => { opened.push(u); }, getAppVersion: () => Promise.resolve('9.9.9') };
  const ctx = vm.createContext({
    window: win,
    document: { getElementById: (id) => el(id) },
    localStorage: { getItem: (k) => (k === 'livetext_lang' ? (lang === undefined ? null : lang) : null) }
  });
  ctx.globalThis = ctx;
  vm.runInContext(read('about-links.js'), ctx);
  win.LtAboutLinks = ctx.LtAboutLinks;
  vm.runInContext(read('about.js'), ctx);
  const click = (id) => { let prevented = false; els[id].handlers.click({ preventDefault() { prevented = true; } }); return prevented; };
  return { els, opened, click };
}

test('opening About opens nothing; each link opens its own address on a click', () => {
  const page = runAbout({ lang: 'en' });
  assert.deepStrictEqual(page.opened, [], 'nothing opens when the window loads');
  assert.ok(page.click('donate-link'), 'the click is taken over');
  assert.deepStrictEqual(page.opened, ['https://ko-fi.com/emmanuelferron']);
  page.click('issues-link');
  page.click('mail-link');
  assert.deepStrictEqual(page.opened, ['https://ko-fi.com/emmanuelferron', 'https://github.com/OnQue-Tools/LiveText/issues', 'mailto:support@onque.io']);
});

test('the texts follow the interface language of the control window', () => {
  const de = runAbout({ lang: 'de' });
  assert.strictEqual(de.els['donate-link'].textContent, 'Diese Tools unterstützen');
  assert.strictEqual(de.els['support-line'].textContent, links.TEXT.de.line);
  assert.strictEqual(de.els['issues-link'].textContent, links.TEXT.de.request);
  assert.strictEqual(de.els['donate-link'].dir, 'ltr');
  assert.strictEqual(de.els['mail-link'].textContent, '', 'the address is left as the page has it');
});

test('Hebrew reads right to left, and it is the language when none was chosen', () => {
  for (const lang of ['he', undefined, 'zz']) {
    const he = runAbout({ lang });
    assert.strictEqual(he.els['donate-link'].textContent, 'לתמוך בכלים האלה');
    assert.strictEqual(he.els['support-line'].dir, 'rtl');
    assert.strictEqual(he.els['issues-link'].dir, 'rtl');
  }
});

test('without the app bridge a click does nothing and nothing throws', () => {
  const page = runAbout({ lang: 'en', electronAPI: false });
  assert.ok(page.click('donate-link'));
  assert.deepStrictEqual(page.opened, []);
});

test('the donation link is in About only: no other window or script names it', () => {
  const files = [...fs.readdirSync(root), ...fs.readdirSync(path.join(root, 'ai')).map((f) => 'ai/' + f)]
    .filter((f) => /\.(html|js|css)$/.test(f));
  const naming = files.filter((f) => /ko-fi/i.test(read(f))).sort();
  assert.deepStrictEqual(naming, ['about-links.js', 'ai/external-links.js']);
  assert.ok(!/ko-fi|about-links/i.test(read('main.js')), 'the main process never opens it by itself');
});

test('the About window is tall enough for the page with its support links, the same from both places that open it', () => {
  const heights = [...read('main.js').matchAll(/openPopup\(\{ id: 'about', file: 'about\.html', width: 460, height: (\d+),/g)].map((m) => Number(m[1]));
  assert.strictEqual(heights.length, 2, 'the menu and the About button');
  assert.strictEqual(heights[0], heights[1]);
  assert.ok(heights[0] >= 815, `height ${heights[0]}: the page is 774 px tall plus the title bar`);
});

test('the About footer names the MIT licence of the public source, under the copyright line', () => {
  const footer = /<div class="about-footer">([\s\S]*?)<\/div>/.exec(read('about.html'));
  assert.ok(footer, 'the footer');
  assert.strictEqual(footer[1], 'Copyright © 2026 Emmanuel Ferron · onque.io<br>Open source under the MIT License.');
  assert.ok(!/all rights reserved/i.test(read('about.html')), 'no line that contradicts the licence');
});
