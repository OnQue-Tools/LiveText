'use strict';
// The Session Log on disk: every entry is appended to a text file as soon as it is logged, so quitting
// without exporting, or a crash, no longer loses the journal. One file per session, never overwritten.
// UTF-8 with a byte order mark, so Notepad and Word open the Hebrew text without asking.
const nodeFs = require('fs');
const os = require('os');
const path = require('path');

const two = (n) => String(n).padStart(2, '0');

function journalFileName(date) {
  const day = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
  const time = `${two(date.getHours())}-${two(date.getMinutes())}-${two(date.getSeconds())}`;
  return `livetext-journal-${day}_${time}.txt`;
}

function createJournal({ dir, now = () => new Date(), fs = nodeFs, eol = os.EOL }) {
  let file = null;

  function open() {
    fs.mkdirSync(dir, { recursive: true });
    const base = journalFileName(now()).replace(/\.txt$/, '');
    for (let n = 1; ; n++) {
      const candidate = path.join(dir, n === 1 ? `${base}.txt` : `${base}-${n}.txt`);
      try {
        fs.writeFileSync(candidate, '﻿', { flag: 'wx' });
        return candidate;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
    }
  }

  return {
    append(entry) {
      try {
        if (!file) file = open();
        fs.appendFileSync(file, String(entry).replace(/\r?\n/g, ' ') + eol, 'utf8');
        return { ok: true, path: file };
      } catch (err) {
        return { ok: false, error: err.message };
      }
    },
  };
}

module.exports = { journalFileName, createJournal };
