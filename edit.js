'use strict';

/* ═══════════════════════════════════════════════════════
   LiveText — edit.js
   Detached edit window. Mirrors the main editor's content
   via IPC but keeps its own scroll position independent.
═══════════════════════════════════════════════════════ */

const editor          = document.getElementById('edit-editor');
const statusEl        = document.querySelector('.edit-status');
const markersNavEl    = document.getElementById('edit-markers-nav');

const btnBold      = document.getElementById('edit-btn-bold');
const btnItalic    = document.getElementById('edit-btn-italic');
const btnUnderline = document.getElementById('edit-btn-underline');
const btnRtl       = document.getElementById('edit-btn-rtl');
const btnLtr       = document.getElementById('edit-btn-ltr');

let _suppressBroadcast = false; // prevents echo loop

/* ── Receive content updates from control window ─────── */
if (window.electronAPI && window.electronAPI.onEditSync) {
  window.electronAPI.onEditSync(({ html, direction }) => {
    // Save scroll position and selection
    const scrollTop = editor.scrollTop;
    const sel       = window.getSelection();
    const range     = sel && sel.rangeCount > 0 ? sel.getRangeAt(0).cloneRange() : null;
    const anchorNode   = range ? range.startContainer : null;
    const anchorOffset = range ? range.startOffset    : 0;

    _suppressBroadcast = true;
    editor.innerHTML = html;
    if (direction) {
      editor.dir = direction;
      btnRtl.classList.toggle('active', direction === 'rtl');
      btnLtr.classList.toggle('active', direction === 'ltr');
    }
    _suppressBroadcast = false;

    editor.scrollTop = scrollTop;

    // Best-effort caret restore — if anchor node still exists in new DOM
    try {
      if (anchorNode && editor.contains(anchorNode)) {
        const newRange = document.createRange();
        const maxOff = anchorNode.nodeType === Node.TEXT_NODE
          ? anchorNode.textContent.length
          : anchorNode.childNodes.length;
        newRange.setStart(anchorNode, Math.min(anchorOffset, maxOff));
        newRange.collapse(true);
        sel.removeAllRanges();
        sel.addRange(newRange);
      }
    } catch (_) { /* ignore */ }

    renderMarkersNav();
    setStatus('synced');
    // Re-apply find highlights if the bar is open (innerHTML wipe clears them)
    if (editFindBarEl && editFindBarEl.style.display !== 'none') {
      _editFindMatches    = [];
      _editFindCurrentIdx = -1;
      editRunFind(editFindInputEl ? editFindInputEl.value : '');
    }
  });
}

/* ── Broadcast edits back to control window ──────────── */
let _editFindHighlighting = false; // suppress re-entry during find marking

function broadcast() {
  if (_suppressBroadcast) return;
  if (_editFindHighlighting) return;
  if (!window.electronAPI || !window.electronAPI.broadcastEditReverse) return;
  // Strip find marks so control window never receives them
  const bcastClone = editor.cloneNode(true);
  bcastClone.querySelectorAll('mark.lt-find-match').forEach(mark => {
    const parent = mark.parentNode;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
  });
  bcastClone.normalize();
  window.electronAPI.broadcastEditReverse({
    html:      bcastClone.innerHTML,
    direction: editor.dir || 'rtl'
  });
  setStatus('dirty');
  // Debounce a "synced" flash after the broadcast settles
  clearTimeout(broadcast._t);
  broadcast._t = setTimeout(() => setStatus('synced'), 250);
}

editor.addEventListener('input', broadcast);

editor.addEventListener('paste', (e) => {
  e.preventDefault();
  const cd = e.clipboardData || window.clipboardData;
  if (!cd) return;
  const html  = cd.getData('text/html');
  const plain = cd.getData('text/plain');

  let inserted = false;
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);

  if (html && html.trim()) {
    const cleaned = sanitizeWordHTML(html);
    if (cleaned) {
      const tmp = document.createElement('div');
      tmp.innerHTML = cleaned;
      const frag = document.createDocumentFragment();
      while (tmp.firstChild) frag.appendChild(tmp.firstChild);
      range.deleteContents();
      range.insertNode(frag);
      range.collapse(false);
      sel.removeAllRanges();
      sel.addRange(range);
      inserted = true;
    }
  }
  if (!inserted && plain) {
    // Collapse runs of blank lines so Word paragraphs don't double-space
    const normalised = plain.replace(/\r\n/g, '\n').replace(/\n{3,}/g, '\n\n');
    document.execCommand('insertText', false, normalised);
    inserted = true;
  }
  if (inserted) {
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  }
});

// Strip inline styles / classes / Word junk from pasted HTML so font-size
// settings keep working. Mirrors control.js#sanitizeImportedHTML.
function sanitizeWordHTML(html) {
  const ALLOWED = new Set(['P','BR','B','STRONG','I','EM','U','SPAN','DIV','H1','H2','H3','H4','H5','H6']);
  const tmp = document.createElement('div');
  tmp.innerHTML = html;
  tmp.querySelectorAll('style, script, meta, link, title').forEach(n => n.remove());
  tmp.querySelectorAll('*').forEach(n => {
    if (n.tagName && n.tagName.includes(':')) {
      while (n.firstChild) n.parentNode.insertBefore(n.firstChild, n);
      n.remove();
    }
  });
  const walk = (node) => {
    [...node.children].forEach(walk);
    if (!ALLOWED.has(node.tagName)) {
      while (node.firstChild) node.parentNode.insertBefore(node.firstChild, node);
      node.remove();
      return;
    }
    [...node.attributes].forEach(a => node.removeAttribute(a.name));
    if (/^H[1-6]$/.test(node.tagName)) {
      const p = document.createElement('p');
      while (node.firstChild) p.appendChild(node.firstChild);
      node.replaceWith(p);
    }
  };
  [...tmp.children].forEach(walk);
  tmp.querySelectorAll('p').forEach(p => {
    const txt = (p.textContent || '').replace(/\u00A0/g, ' ').trim();
    if (!txt && !p.querySelector('br')) p.remove();
  });
  return tmp.innerHTML;
}

/* ── Toolbar buttons ─────────────────────────────────── */
function toggleFormat(cmd) {
  editor.focus();
  document.execCommand(cmd);
  syncFormatState();
  broadcast();
}

function syncFormatState() {
  btnBold.classList.toggle('active',      document.queryCommandState('bold'));
  btnItalic.classList.toggle('active',    document.queryCommandState('italic'));
  btnUnderline.classList.toggle('active', document.queryCommandState('underline'));
}

btnBold.addEventListener('click',      () => toggleFormat('bold'));
btnItalic.addEventListener('click',    () => toggleFormat('italic'));
btnUnderline.addEventListener('click', () => toggleFormat('underline'));

btnRtl.addEventListener('click', () => {
  editor.dir = 'rtl';
  btnRtl.classList.add('active');
  btnLtr.classList.remove('active');
  broadcast();
});
btnLtr.addEventListener('click', () => {
  editor.dir = 'ltr';
  btnLtr.classList.add('active');
  btnRtl.classList.remove('active');
  broadcast();
});

editor.addEventListener('keydown', (e) => {
  if (LtMacKeys.modKey(e) && e.key === 'b') { e.preventDefault(); toggleFormat('bold');      }
  if (LtMacKeys.modKey(e) && e.key === 'i') { e.preventDefault(); toggleFormat('italic');    }
  if (LtMacKeys.modKey(e) && e.key === 'u') { e.preventDefault(); toggleFormat('underline'); }
  if (LtMacKeys.modKey(e) && e.key === 'f') { e.preventDefault(); editOpenFind();           }
});

editor.addEventListener('mouseup', syncFormatState);
editor.addEventListener('keyup',   syncFormatState);

/* ── Status indicator ────────────────────────────────── */
function setStatus(_state) {
  // Status indicator removed; keep as no-op to avoid errors
}

/* ── Markers navigation ──────────────────────────────── */
function renderMarkersNav() {
  if (!markersNavEl) return;
  const markers = Array.from(editor.querySelectorAll('.livetext-marker'));
  markersNavEl.innerHTML = '';
  markers.forEach(m => {
    const chip = document.createElement('span');
    chip.className   = 'edit-marker-chip';
    chip.textContent = `⚑${m.dataset.markerLabel || m.dataset.markerId}`;
    chip.addEventListener('click', () => {
      m.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    markersNavEl.appendChild(chip);
  });
}

/* ── Request initial content from control window ─────── */
if (window.electronAPI && window.electronAPI.requestEditSync) {
  window.electronAPI.requestEditSync();
}

/* ── Live bar — shows output scroll position ─────────── */
const editLiveBar = document.getElementById('edit-live-bar');

if (window.electronAPI && window.electronAPI.onScrollOffset && editLiveBar) {
  window.electronAPI.onScrollOffset((offset) => {
    // Map editor-space offset to the edit window's visible area
    const edH = editor.scrollHeight;
    if (edH <= 0) return;
    const ratio = offset / edH;
    const yPos  = ratio * editor.clientHeight;
    editLiveBar.style.display = 'block';
    editLiveBar.style.top     = `${Math.max(0, yPos - editor.scrollTop)}px`;
  });
}

/* ═══════════════════════════════════════════════════════
   FIND BAR  (Ctrl+F)
═══════════════════════════════════════════════════════ */

let _editFindMatches    = [];
let _editFindCurrentIdx = -1;

const editFindBarEl    = document.getElementById('edit-find-bar');
const editFindInputEl  = document.getElementById('edit-find-input');
const editFindCountEl  = document.getElementById('edit-find-count');
const editFindPrevBtn  = document.getElementById('edit-find-prev');
const editFindNextBtn  = document.getElementById('edit-find-next');
const editFindCloseBtn = document.getElementById('edit-find-close');

function editOpenFind() {
  if (!editFindBarEl) return;
  editFindBarEl.style.display = 'flex';
  editFindInputEl.focus();
  editFindInputEl.select();
  editRunFind(editFindInputEl.value);
}

function editCloseFind() {
  if (!editFindBarEl) return;
  editFindBarEl.style.display = 'none';
  editClearFindMarks();
  _editFindMatches    = [];
  _editFindCurrentIdx = -1;
  editUpdateFindCount();
}

function editClearFindMarks() {
  _editFindHighlighting = true;
  editor.querySelectorAll('mark.lt-find-match').forEach(mark => {
    const parent = mark.parentNode;
    while (mark.firstChild) parent.insertBefore(mark.firstChild, mark);
    mark.remove();
  });
  editor.normalize();
  _editFindHighlighting = false;
}

function editRunFind(query) {
  editClearFindMarks();
  _editFindMatches    = [];
  _editFindCurrentIdx = -1;

  if (!query) { editUpdateFindCount(); return; }

  const queryLower = query.toLowerCase();
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null);
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);

  _editFindHighlighting = true;
  for (const node of textNodes) {
    const text      = node.textContent;
    const textLower = text.toLowerCase();
    let lastIdx = 0;
    const parts = [];
    let idx;
    while ((idx = textLower.indexOf(queryLower, lastIdx)) !== -1) {
      if (idx > lastIdx) parts.push(document.createTextNode(text.slice(lastIdx, idx)));
      const mark = document.createElement('mark');
      mark.className   = 'lt-find-match';
      mark.textContent = text.slice(idx, idx + query.length);
      parts.push(mark);
      _editFindMatches.push(mark);
      lastIdx = idx + query.length;
    }
    if (parts.length === 0) continue;
    if (lastIdx < text.length) parts.push(document.createTextNode(text.slice(lastIdx)));
    const parent = node.parentNode;
    for (const part of parts) parent.insertBefore(part, node);
    node.remove();
  }
  _editFindHighlighting = false;

  if (_editFindMatches.length > 0) {
    _editFindCurrentIdx = 0;
    editActivateFindMatch(0);
  } else {
    editUpdateFindCount();
  }
}

function editActivateFindMatch(idx) {
  _editFindMatches.forEach(m => m.classList.remove('lt-find-match-active'));
  if (idx < 0 || idx >= _editFindMatches.length) return;
  _editFindCurrentIdx = idx;
  _editFindMatches[idx].classList.add('lt-find-match-active');
  _editFindMatches[idx].scrollIntoView({ behavior: 'smooth', block: 'center' });
  editUpdateFindCount();
}

function editGoFindNext() {
  if (!_editFindMatches.length) return;
  editActivateFindMatch((_editFindCurrentIdx + 1) % _editFindMatches.length);
}

function editGoFindPrev() {
  if (!_editFindMatches.length) return;
  editActivateFindMatch((_editFindCurrentIdx - 1 + _editFindMatches.length) % _editFindMatches.length);
}

function editUpdateFindCount() {
  if (!editFindCountEl) return;
  if (_editFindMatches.length === 0) {
    editFindCountEl.textContent = (editFindInputEl && editFindInputEl.value) ? '0 / 0' : '';
  } else {
    editFindCountEl.textContent = `${_editFindCurrentIdx + 1} / ${_editFindMatches.length}`;
  }
}

if (editFindInputEl) {
  editFindInputEl.addEventListener('input', () => editRunFind(editFindInputEl.value));
  editFindInputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter')  { e.preventDefault(); e.shiftKey ? editGoFindPrev() : editGoFindNext(); }
    if (e.key === 'Escape') { e.preventDefault(); editCloseFind(); editor.focus(); }
  });
}
if (editFindNextBtn)  editFindNextBtn.addEventListener('click',  editGoFindNext);
if (editFindPrevBtn)  editFindPrevBtn.addEventListener('click',  editGoFindPrev);
if (editFindCloseBtn) editFindCloseBtn.addEventListener('click', () => { editCloseFind(); editor.focus(); });

const editBtnFind = document.getElementById('edit-btn-find');
if (editBtnFind) editBtnFind.addEventListener('click', editOpenFind);

// Document-level Ctrl+F so the shortcut works regardless of focus
document.addEventListener('keydown', (e) => {
  if (LtMacKeys.modKey(e) && e.key === 'f') {
    if (document.activeElement === editFindInputEl) return;
    e.preventDefault();
    editOpenFind();
  }
});
