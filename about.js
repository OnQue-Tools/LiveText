'use strict';

// Version from the main process (package.json), so a new build can't show an old number
const versionEl = document.getElementById('about-version');
if (versionEl && window.electronAPI && window.electronAPI.getAppVersion) {
  window.electronAPI.getAppVersion()
    .then((v) => { if (v) versionEl.textContent = 'VERSION ' + v; })
    .catch(() => {});
}

// Wire up the onque.io link to open in the system browser
const siteLink = document.getElementById('site-link');
if (siteLink && window.electronAPI) {
  siteLink.addEventListener('click', (e) => {
    e.preventDefault();
    window.electronAPI.openExternal('https://onque.io');
  });
}

// Support links (about-links.js): the donation link, the page for requests and problems, and the
// support address. Their text follows the interface language chosen in the control window. Each opens
// in the default browser or mail program only when it is clicked; loading this window opens nothing.
const aboutLinks = window.LtAboutLinks;
if (aboutLinks) {
  let lang = 'he'; // the app's language when none was chosen (control.js)
  try {
    const saved = localStorage.getItem('livetext_lang');
    if (Object.prototype.hasOwnProperty.call(aboutLinks.TEXT, saved)) lang = saved;
  } catch (_) {}
  const text = aboutLinks.aboutText(lang);
  const say = (id, value) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = value;
    el.dir = lang === 'he' ? 'rtl' : 'ltr';
  };
  say('support-line', text.line);
  say('donate-link', text.donate);
  say('issues-link', text.request);

  const opens = (id, url) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', (e) => {
      e.preventDefault();
      if (window.electronAPI && window.electronAPI.openExternal) window.electronAPI.openExternal(url);
    });
  };
  opens('donate-link', aboutLinks.DONATE_URL);
  opens('issues-link', aboutLinks.ISSUES_URL);
  opens('mail-link', aboutLinks.MAIL_URL);
}
