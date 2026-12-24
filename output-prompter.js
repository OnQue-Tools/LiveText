'use strict';

/* ═══════════════════════════════════════════════════════
   LiveText — output-prompter.js
   Full-screen teleprompter renderer.
   Text fills the screen and scrolls via translateY driven
   by the pitch value received in overlay-update payloads.
   Space bar toggles play/pause.
═══════════════════════════════════════════════════════ */

const prompterBox    = document.getElementById('prompter-box');
const overlayEl      = document.getElementById('prompter-overlay');
const statusEl       = document.getElementById('prompter-status');

/* ── Scroll state ────────────────────────────────────── */

let _scrollSpeed  = 0;   // px per frame factor (0 = stopped)
let _scrollDir    = 'up';
let _rafId        = null;
let _scrollAccum  = 0;
// offsetY: total upward shift. 0 = text starts at bottom of viewport.
// Increases as we scroll "up" (roll toward reading position).
let _offsetY      = 0;
let _paused       = false;
let _pausedSpeed  = 0;   // speed to resume to
let _frameCount   = 0;   // for throttled scroll progress reporting

// Fixed-resolution scaling: render at editor width, CSS-scale to fill screen.
let _scale     = 1;
let _virtualVH = window.innerHeight; // viewport height in local (unscaled) coords

function maxOffset() {
  // Total scrollable distance in local coords:
  // one virtual viewport (to bring top of text into view) + full content height.
  return Math.max(0, _virtualVH + prompterBox.offsetHeight);
}

function applyTransform() {
  // scale(s) translateY(y): translateY applies first (local coords), then scale.
  // At _offsetY = 0 the top of prompterBox is at _virtualVH (off-screen bottom).
  // Shifting up by _offsetY px moves content into view.
  if (_scale !== 1) {
    prompterBox.style.transform = `scale(${_scale}) translateY(${-_offsetY}px)`;
  } else {
    prompterBox.style.transform = `translateY(${-_offsetY}px)`;
  }
}

function reportProgress() {
  if (window.electronAPI && window.electronAPI.reportScrollProgress) {
    const contentH = prompterBox.offsetHeight;
    // How much content has scrolled past the top of the viewport.
    // _offsetY must reach _virtualVH before any content enters the viewport,
    // so content-relative scroll = max(0, _offsetY - _virtualVH).
    const contentScrolled = Math.max(0, _offsetY - _virtualVH);
    const scrollableContent = Math.max(0, contentH - _virtualVH);
    const ratio = scrollableContent > 0 ? contentScrolled / scrollableContent : 0;
    // viewportRatio: what fraction of total content is visible at once
    const viewportRatio = contentH > 0 ? _virtualVH / contentH : 1;
    window.electronAPI.reportScrollProgress(ratio, viewportRatio);
  }
}

function startLoop() {
  if (_rafId) return;
  function step() {
    if (_scrollSpeed > 0 && !_paused) {
      _scrollAccum += _scrollSpeed * 0.5;
      if (_scrollAccum >= 1) {
        const px = Math.floor(_scrollAccum);
        _scrollAccum -= px;
        if (_scrollDir === 'up') {
          _offsetY = Math.min(maxOffset(), _offsetY + px);
        } else {
          _offsetY = Math.max(0, _offsetY - px);
        }
        applyTransform();
        // Report scroll progress ~4x/sec at 60fps
        _frameCount++;
        if (_frameCount % 15 === 0) reportProgress();
      }
    }
    _rafId = requestAnimationFrame(step);
  }
  _rafId = requestAnimationFrame(step);
}

function stopLoop() {
  if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
  _scrollAccum = 0;
}

function pauseResume() {
  _paused = !_paused;
  if (_paused) {
    _pausedSpeed = _scrollSpeed;
    statusEl.textContent = '⏸ PAUSED — Space to continue';
    overlayEl.classList.add('visible');
  } else {
    _scrollSpeed = _pausedSpeed;
    overlayEl.classList.remove('visible');
    if (_scrollSpeed > 0) startLoop();
  }
}

/* ── Helpers ─────────────────────────────────────────── */

function hexToRgb(hex) {
  const clean = (hex || '#111111').replace('#', '').padEnd(6, '0');
  return {
    r: parseInt(clean.slice(0, 2), 16) || 0,
    g: parseInt(clean.slice(2, 4), 16) || 0,
    b: parseInt(clean.slice(4, 6), 16) || 0
  };
}

function normaliseHtml(html) {
  if (!html) return '';
  return html
    .replace(/<(div|p)[^>]*>/gi, '<br>')
    .replace(/<\/(div|p)>/gi, '')
    .replace(/^(<br\s*\/?>\s*)+/i, '');
}

/* ── Main render function ────────────────────────────── */

let _lastText = null; // track last rendered text to avoid needless DOM rebuilds

function applyPayload(payload) {
  const {
    text        = '',
    fontFamily  = 'Frank Ruhl Libre',
    fontSize    = 64,
    textColor   = '#ffffff',
    bold        = false,
    italic      = false,
    underline   = false,
    textAlign   = 'right',
    direction   = 'rtl',
    strokeColor = '#000000',
    strokeWidth = 0,
    bgColor     = '#111111',
    padding     = 48,
    scrollSpeed = 0,
    scrollDir   = 'up',
    editorWidth    = 0,
    editorPaddingH = 16
  } = payload;

  // Content — show everything, no line clipping.
  // Only update innerHTML when text actually changes so a marker jump
  // position is not destroyed by the next pitch-slider payload.
  const normText = normaliseHtml(text);
  if (normText !== _lastText) {
    _lastText = normText;
    prompterBox.innerHTML = normText;
  }

  // The prompter mirrors the editor box exactly.
  // Apply all typography from the payload so it matches the editor.
  prompterBox.style.fontFamily  = `'${fontFamily}', serif`;
  prompterBox.style.fontSize    = `${fontSize}px`;
  prompterBox.style.color       = textColor;
  prompterBox.style.fontWeight  = bold      ? 'bold'      : 'normal';
  prompterBox.style.fontStyle   = italic    ? 'italic'    : 'normal';
  prompterBox.style.textDecoration = underline ? 'underline' : 'none';
  prompterBox.style.textAlign   = textAlign;
  prompterBox.style.direction   = direction;
  prompterBox.setAttribute('dir', direction);
  document.documentElement.setAttribute('dir', direction);

  if (strokeWidth > 0) {
    prompterBox.style.webkitTextStroke = `${strokeWidth}px ${strokeColor}`;
    prompterBox.style.paintOrder       = 'stroke fill';
  } else {
    prompterBox.style.webkitTextStroke = '0px transparent';
    prompterBox.style.paintOrder       = 'fill stroke';
  }

  prompterBox.style.padding = `${padding}px ${editorPaddingH}px`;

  // Fixed-resolution scaling: render at the editor's exact width so line
  // breaks match, then CSS-scale to fill the output screen.
  if (editorWidth > 0) {
    _scale     = window.innerWidth / editorWidth;
    _virtualVH = window.innerHeight / _scale;
    prompterBox.style.width           = `${editorWidth}px`;
    prompterBox.style.left            = '0';
    prompterBox.style.right           = 'auto';
    prompterBox.style.top             = `${_virtualVH}px`;
    prompterBox.style.transformOrigin = 'top left';
  } else {
    _scale     = 1;
    _virtualVH = window.innerHeight;
    prompterBox.style.top             = '100vh';
  }

  // Solid background
  const { r, g, b } = hexToRgb(bgColor);
  document.body.style.background = `rgb(${r},${g},${b})`;

  // Scroll speed — update live (spring release sends 0)
  if (!_paused) {
    _scrollSpeed = scrollSpeed;
    _scrollDir   = scrollDir;
    if (_scrollSpeed > 0) { startLoop(); }
    // Don't stop the loop on speed=0 so the last position is preserved
  }

  applyTransform();

  // Atomic marker jump: if the payload includes a marker id, jump after
  // the browser has computed layout (next animation frame).
  if (payload.jumpToMarkerId) {
    const markerId = payload.jumpToMarkerId;
    requestAnimationFrame(() => jumpToMarker(markerId));
  }
}

/* ── Marker jump ─────────────────────────────────────── */

function jumpToMarker(id) {
  // Force synchronous reflow so offsetTop is accurate after any innerHTML change
  void prompterBox.offsetHeight;
  const anchor = document.getElementById(`lt-anchor-${id}`);
  if (!anchor) return;
  // prompterBox starts at top = _virtualVH so _offsetY=0 means text is fully off-screen bottom.
  // _offsetY must reach _virtualVH before the top of the text enters the viewport.
  // To land anchor ~1/3 from the top of the viewport:
  const target = _virtualVH + anchor.offsetTop - _virtualVH * 0.33;
  _offsetY     = Math.min(maxOffset(), Math.max(0, target));
  _scrollAccum = 0;
  applyTransform();
  reportProgress();
}

/* ── Keyboard: Space = pause/resume ─────────────────── */

document.addEventListener('keydown', (e) => {
  if (e.code === 'Space') {
    e.preventDefault();
    pauseResume();
  }
});

/* ── Wire up IPC ─────────────────────────────────────── */

if (window.electronAPI) {
  window.electronAPI.onOverlayUpdate(applyPayload);
  window.electronAPI.onScrollToMarker(jumpToMarker);
}
