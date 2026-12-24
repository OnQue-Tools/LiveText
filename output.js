'use strict';

/* ═══════════════════════════════════════════════════════
   LiveText — output.js
   Receives overlay-update IPC payloads and renders them.
═══════════════════════════════════════════════════════ */

const textBox = document.getElementById('text-box');

/* ── Helpers ─────────────────────────────────────────── */

/**
 * Converts a #rrggbb hex colour to an {r,g,b} object.
 * Gracefully handles malformed input.
 */
function hexToRgb(hex) {
  const clean = (hex || '#000000').replace('#', '').padEnd(6, '0');
  return {
    r: parseInt(clean.slice(0, 2), 16) || 0,
    g: parseInt(clean.slice(2, 4), 16) || 0,
    b: parseInt(clean.slice(4, 6), 16) || 0
  };
}

/**
 * Normalises contenteditable HTML (div/p block wrappers → <br>)
 * then returns only the last `maxLines` lines joined by <br>.
 *
 * Inline markup (bold, italic, underline) is preserved within
 * each line fragment; only block-level structure is stripped.
 */
function clipToMaxLines(html, maxLines, cursorLine) {
  if (!html) return '';
  if (!maxLines || maxLines <= 0) return html;

  // 1. Replace opening div/p tags with <br> to mark line boundaries
  // 2. Strip closing div/p tags (they are now redundant)
  // 3. Collapse only leading <br> artefacts at the very start
  const normalised = html
    .replace(/<(div|p)[^>]*>/gi, '<br>')
    .replace(/<\/(div|p)>/gi,    '')
    .replace(/^(<br\s*\/?>\s*)+/i, '');

  // Split on any <br> variant
  const lines = normalised.split(/<br\s*\/?>/i);

  if (typeof cursorLine === 'number' && cursorLine >= 0) {
    // Cursor-based windowing — show maxLines lines ending at the cursor line.
    //
    // A contenteditable empty line (<div><br></div>) normalises to TWO consecutive
    // empty entries in `lines` (one from the <div>→<br> replacement, one from the
    // <br> inside it).  Collapse any run of consecutive trailing empties to ONE so
    // the cursor's empty line is represented but not duplicated.
    while (lines.length > 1 &&
           lines[lines.length - 1].trim() === '' &&
           lines[lines.length - 2].trim() === '') {
      lines.pop();
    }
    // Clamp cursor to the actual number of available lines.
    const end   = Math.min(lines.length, cursorLine + 1);
    const start = Math.max(0, end - maxLines);
    return lines.slice(start, end).join('<br>');
  }

  // No cursor position: strip trailing empty/whitespace-only lines then take tail.
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }

  if (lines.length === 0) return '';
  if (lines.length <= maxLines) return lines.join('<br>');

  // Fallback: keep the most-recent `maxLines` lines (tail)
  return lines.slice(-maxLines).join('<br>');
}

/* ── Main render function ────────────────────────────── */

function applyPayload(payload) {
  const {
    text        = '',
    fontFamily  = 'Frank Ruhl Libre',
    fontSize    = 48,
    textColor   = '#ffffff',
    bold        = false,
    italic      = false,
    underline   = false,
    textAlign   = 'right',
    direction   = 'rtl',
    strokeColor = '#000000',
    strokeWidth = 0,
    bgColor     = '#000000',
    bgOpacity   = 0,
    padding     = 16,
    maxLines    = 3,
    scrollSpeed = 0,
    scrollDir   = 'up',
    outputMode  = 'livetext',
    editorWidth    = 0,
    editorPaddingH = 16
  } = payload;

  // ── Mode-aware scroll handling ──
  if (outputMode === 'prompter') {
    // Prompter: show ALL content so there is something to scroll through
    textBox.style.maxHeight = 'none';
    _scrollSpeed = scrollSpeed;
    _scrollDir   = scrollDir;
    // Start/stop the RAF loop — but NEVER wipe _scrollOffset here;
    // the user's current scroll position must survive speed-0 pauses.
    if (_scrollSpeed > 0) { startScrollLoop(); } else { pauseScrollLoop(); }
  } else {
    // Live Text: reset everything. Flexbox justify-content:flex-end (set in CSS)
    // anchors text to the bottom of the box; overflow clips at the top so the
    // newest lines are always visible. max-height:100vh keeps the box bounded
    // to the window size — it never grows beyond what the user set.
    stopScrollLoop();
    textBox.style.maxHeight = '100vh';
  }

  // ── Write content ──
  if (outputMode === 'prompter') {
    // Normalise block markup to <br> but keep ALL lines
    textBox.innerHTML = clipToMaxLines(text, 999999);
  } else {
    // First pass: hard-clip on <br> count (fast path)
    textBox.innerHTML = clipToMaxLines(text, maxLines, payload.cursorLineIndex);
  }

  // ── Apply all styles ──

  // Background
  const { r, g, b } = hexToRgb(bgColor);
  const alpha = Math.min(1, Math.max(0, bgOpacity / 100));
  textBox.style.backgroundColor = `rgba(${r},${g},${b},${alpha})`;

  // Typography
  textBox.style.fontFamily  = `'${fontFamily}', serif`;
  textBox.style.fontSize    = `${fontSize}px`;
  textBox.style.color       = textColor;
  textBox.style.textAlign   = textAlign;
  textBox.style.direction   = direction;
  textBox.setAttribute('dir', direction);
  document.documentElement.setAttribute('dir', direction);

  // Global weight / style / decoration
  textBox.style.fontWeight      = bold      ? 'bold'      : 'normal';
  textBox.style.fontStyle       = italic    ? 'italic'    : 'normal';
  textBox.style.textDecoration  = underline ? 'underline' : 'none';

  // Text stroke
  if (strokeWidth > 0) {
    textBox.style.webkitTextStroke = `${strokeWidth}px ${strokeColor}`;
    textBox.style.paintOrder       = 'stroke fill';
  } else {
    textBox.style.webkitTextStroke = '0px transparent';
    textBox.style.paintOrder       = 'fill stroke';
  }

  // Padding & fixed-width scaling
  // Render at the editor's exact width so line breaks match, then
  // CSS-scale to fill the output window.
  if (editorWidth > 0) {
    textBox.style.width   = `${editorWidth}px`;
    textBox.style.left    = '0';
    textBox.style.right   = 'auto';
    textBox.style.padding = `${padding}px ${editorPaddingH}px`;
    const scale = window.innerWidth / editorWidth;
    textBox.style.transformOrigin = 'bottom left';
    textBox.style.transform       = `scale(${scale})`;
  } else {
    textBox.style.padding = `${padding}px`;
  }

  // Second pass: trim by actual rendered height is handled by the line-count
  // clip above; no further DOM trimming is needed for livetext mode.
}

/* ── Auto-scroll (teleprompter) loop ─────────────────── */

let _scrollSpeed  = 0;
let _scrollDir    = 'up';
let _rafId        = null;
let _scrollAccum  = 0;   // sub-pixel accumulator for smooth fractional speeds
let _scrollOffset = 0;   // total px the text-box has been translated upward

function startScrollLoop() {
  if (_rafId) return;
  function step() {
    if (_scrollSpeed > 0) {
      _scrollAccum += _scrollSpeed * 0.4;
      if (_scrollAccum >= 1) {
        const px = Math.floor(_scrollAccum);
        _scrollAccum -= px;
        if (_scrollDir === 'up') {
          // Cap at the top of the content so we don't scroll past it
          const maxOff = Math.max(0, textBox.offsetHeight - window.innerHeight);
          _scrollOffset = Math.min(maxOff, _scrollOffset + px);
        } else {
          _scrollOffset = Math.max(0, _scrollOffset - px);
        }
        textBox.style.transform = `translateY(${-_scrollOffset}px)`;
      }
    }
    _rafId = requestAnimationFrame(step);
  }
  _rafId = requestAnimationFrame(step);
}

// Pause: stop RAF loop but KEEP the current scroll position
function pauseScrollLoop() {
  if (_rafId) { cancelAnimationFrame(_rafId); _rafId = null; }
  _scrollAccum = 0;
}

// Stop: halt the loop AND reset position back to bottom
function stopScrollLoop() {
  pauseScrollLoop();
  _scrollOffset = 0;
  textBox.style.transform = '';
}

/* ── Wire up IPC listener ────────────────────────────── */

if (window.electronAPI) {
  window.electronAPI.onOverlayUpdate(applyPayload);

  // Scroll the output to a specific marker anchor
  window.electronAPI.onScrollToMarker((id) => {
    const anchor = document.getElementById(`lt-anchor-${id}`);
    if (anchor) {
      // Calculate the _scrollOffset that centres the anchor in the viewport.
      // anchor.offsetTop is relative to textBox (its offsetParent).
      // textBox is bottom-anchored: at _scrollOffset=0, its top sits at
      // (viewport.height - textBox.height). Translating by -N moves it up by N.
      const boxH   = textBox.offsetHeight;
      const winH   = window.innerHeight;
      const target = anchor.offsetTop - boxH + winH / 2;
      const maxOff = Math.max(0, boxH - winH);
      _scrollOffset = Math.min(maxOff, Math.max(0, target));
      _scrollAccum  = 0;
      textBox.style.transform = `translateY(${-_scrollOffset}px)`;
    }
  });
}
