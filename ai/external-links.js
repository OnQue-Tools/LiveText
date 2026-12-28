'use strict';
// Which links the app may open in the default browser (used by main.js 'open-external').

const ALLOWED = [
  /^https?:\/\/(www\.)?onque\.io(\/|$)/i, // the host ends there: onque.io.evil.com fails
  /^https:\/\/console\.soniox\.com\/$/,
  /^https:\/\/soniox\.com\/pricing$/,
  /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/?$/, // model pages only, not file links
  /^https:\/\/openmdw\.ai\/license\//,
  /^https:\/\/www\.apache\.org\/licenses\//,
  /^https:\/\/creativecommons\.org\/licenses\//,
  // The About window's support links (about-links.js): these exact addresses only
  /^https:\/\/ko-fi\.com\/emmanuelferron$/,
  /^https:\/\/github\.com\/OnQue-Tools\/LiveText\/issues$/,
  /^mailto:support@onque\.io$/
];

function isAllowedExternal(url) {
  return typeof url === 'string' && ALLOWED.some((re) => re.test(url));
}

module.exports = { isAllowedExternal };
