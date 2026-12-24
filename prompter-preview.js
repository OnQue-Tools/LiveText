'use strict';

/* ═══════════════════════════════════════════════════════
   LiveText — prompter-preview.js
   Read-only preview popup for the Prompter mode.
   Mirrors the prompter output window exactly — same
   content, same scroll position — without interfering
   with the real output.
   Has its own RAF scroll loop so it works even when the
   main output window is not open or not in prompter mode.
═══════════════════════════════════════════════════════ */

const container   = document.getElementById('preview-container');
const previewText = document.getElementById('preview-text');

let _scale       = 1;
let _offset      = 0;
let _speed       = 0;
let _rafId       = null;
let _target      = 0;     // offset reported by the output; eased toward while speed is 0
let _lastTs      = 0;

function applyTransform() {
  previewText.style.transform = `translate3d(0, ${-_offset * _scale}px, 0)`;
}

/* ── Self-contained scroll loop ──────────────────────── */
function startLoop() {
  if (_rafId) return;
  function tick(ts) {
    const dt = Math.min(0.1, _lastTs ? (ts - _lastTs) / 1000 : 0);
    _lastTs = ts;
    if (_speed !== 0) {
      _offset += _speed * 0.4;
      if (_offset < 0) _offset = 0;
      _target = _offset;
      applyTransform();
    } else if (_offset !== _target) {
      _offset = window.LtFollowMotion
        ? window.LtFollowMotion.glide(_offset, _target, dt, window.innerHeight / (_scale || 1))
        : _target;
      applyTransform();
    }
    _rafId = requestAnimationFrame(tick);
  }
  _rafId = requestAnimationFrame(tick);
}

function stopLoop() {
  if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
}

function applySync(payload) {
  if (!payload) return;

  const {
    html             = '',
    direction        = 'rtl',
    textAlign        = 'right',
    fontFamily       = 'Frank Ruhl Libre',
    fontSize         = 56,
    textColor        = '#ffffff',
    bold             = false,
    italic           = false,
    underline        = false,
    bgColor          = '#000000',
    scrollSpeed      = 0,
    editorWidth      = 0,
    editorPadding    = 0,
    editorPaddingH   = null,
    editorLineHeight = '1.6',
    prompterZoom     = 2.0
  } = payload;

  container.style.backgroundColor = bgColor;

  previewText.innerHTML = html;

  const baseScale = editorWidth > 0 ? window.innerWidth / editorWidth : 1;
  _scale = baseScale * prompterZoom;

  previewText.style.fontFamily     = `'${fontFamily}', serif`;
  previewText.style.color          = textColor;
  previewText.style.fontSize       = `${Math.round(fontSize * _scale)}px`;
  previewText.style.lineHeight     = String(editorLineHeight);

  const ph = editorPaddingH == null ? editorPadding : editorPaddingH;
  previewText.style.padding        = `${Math.round(editorPadding * _scale)}px ${Math.round(ph * _scale)}px`;
  previewText.style.fontWeight     = bold      ? 'bold'      : 'normal';
  previewText.style.fontStyle      = italic    ? 'italic'    : 'normal';
  previewText.style.textDecoration = underline ? 'underline' : 'none';
  previewText.style.direction      = direction;
  previewText.setAttribute('dir', direction);
  previewText.style.textAlign      = textAlign;
  previewText.style.width          = `${window.innerWidth}px`;

  _speed = scrollSpeed;
  if (_speed !== 0) {
    startLoop();
  } else if (!_rafId) {
    applyTransform();
  }
}

/* ── Authoritative offset from the real output window ── */
function applyOffset(offset) {
  _target = offset;
  if (_speed !== 0 || !window.LtFollowMotion) {
    _offset = offset;
    applyTransform();
  }
}

// Re-scale when the window is resized
window.addEventListener('resize', () => {
  if (previewText.style.width) {
    previewText.style.width = `${window.innerWidth}px`;
  }
  applyTransform();
});

// Start loop so the window is ready even before any sync arrives
startLoop();

if (window.electronAPI) {
  window.electronAPI.onPrompterSync(applySync);
  window.electronAPI.onScrollOffset(applyOffset);
}

