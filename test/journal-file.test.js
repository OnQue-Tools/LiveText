'use strict';
// The Session Log ("journal") lived only in memory: Save Project & Quit, Discard & Quit or a crash
// lost it. Every entry now goes straight to a text file as well, one file per session.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { journalFileName, createJournal } = require('../journal-file.js');

const AT = new Date(2026, 11, 18, 14, 48, 5);
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lt-journal-'));
const read = (file) => fs.readFileSync(file, 'utf8');

test('the file is named after the date and time the session started', () => {
  assert.strictEqual(journalFileName(AT), 'livetext-journal-2026-12-18_14-48-05.txt');
});
test('no file is made until the first entry', () => {
  const dir = path.join(tempDir(), 'Journal');
  createJournal({ dir, now: () => AT });
  assert.strictEqual(fs.existsSync(dir), false);
});
test('each entry is on disk as soon as it is added, one per line, in order', () => {
  const dir = path.join(tempDir(), 'LiveText', 'Journal');
  const journal = createJournal({ dir, now: () => AT, eol: '\r\n' });
  const first = journal.append('[14:48:05] שלום לכולם');
  assert.deepStrictEqual(first, { ok: true, path: path.join(dir, 'livetext-journal-2026-12-18_14-48-05.txt') });
  assert.strictEqual(read(first.path), '﻿[14:48:05] שלום לכולם\r\n');
  journal.append('[14:48:09] ברוכים הבאים');
  assert.strictEqual(read(first.path), '﻿[14:48:05] שלום לכולם\r\n[14:48:09] ברוכים הבאים\r\n');
});
test('a line break inside an entry does not split it in the file', () => {
  const journal = createJournal({ dir: tempDir(), now: () => AT, eol: '\n' });
  const { path: file } = journal.append('[14:48:05] one\ntwo');
  assert.strictEqual(read(file), '﻿[14:48:05] one two\n');
});
test('a session never writes over an earlier file with the same name', () => {
  const dir = tempDir();
  fs.writeFileSync(path.join(dir, 'livetext-journal-2026-12-18_14-48-05.txt'), 'earlier session');
  const { path: file } = createJournal({ dir, now: () => AT }).append('[14:48:05] new');
  assert.strictEqual(path.basename(file), 'livetext-journal-2026-12-18_14-48-05-2.txt');
  assert.strictEqual(read(path.join(dir, 'livetext-journal-2026-12-18_14-48-05.txt')), 'earlier session');
});
test('when the folder cannot be written, the entry is refused without an exception, and a later one is tried again', () => {
  const blocker = path.join(tempDir(), 'not-a-folder');
  fs.writeFileSync(blocker, '');
  const journal = createJournal({ dir: path.join(blocker, 'Journal'), now: () => AT });
  const res = journal.append('[14:48:05] one');
  assert.strictEqual(res.ok, false);
  assert.ok(res.error);
  fs.rmSync(blocker);
  assert.strictEqual(journal.append('[14:48:06] two').ok, true);
});
