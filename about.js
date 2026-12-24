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
