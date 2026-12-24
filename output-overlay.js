'use strict';

/* ═══════════════════════════════════════════════════════
   LiveText — output-overlay.js
   Two modes:
   OVERLAY  — transparent styled text box (existing)
   PROMPTER — native DOM teleprompter synced via IPC
═══════════════════════════════════════════════════════ */

let currentMode = 'overlay';

const textBox           = document.getElementById('text-box');
const prompterContainer = document.getElementById('prompter-container');
const prompterText      = document.getElementById('prompter-text');

/* ── Helpers ─────────────────────────────────────────── */

function hexToRgb(hex) {
  const clean = (hex || '#000000').replace('#', '').padEnd(6, '0');
  return {
    r: parseInt(clean.slice(0, 2), 16) || 0,
    g: parseInt(clean.slice(2, 4), 16) || 0,
    b: parseInt(clean.slice(4, 6), 16) || 0
  };
}

function clipToMaxLines(html, maxLines, fromTop) {
  if (!html) return '';
  if (!maxLines || maxLines <= 0) return html;
  const normalised = html
    .replace(/<(div|p)[^>]*>/gi, '<br>')
    .replace(/<\/(div|p)>/gi,    '')
    .replace(/^(<br\s*\/?>\s*)+/i, '');
  const lines = normalised.split(/<br\s*\/?>/i);
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') lines.pop();
  if (lines.length === 0) return '';
  if (lines.length <= maxLines) return lines.join('<br>');
  // fromTop=true: control already aligned the slice (marker jump / page nav),
  //               keep the FIRST maxLines so the marker stays at the top.
  // fromTop=false (default): live-typing mode, keep the LAST maxLines so the
  //               newest typed line stays visible.
  return (fromTop ? lines.slice(0, maxLines) : lines.slice(-maxLines)).join('<br>');
}

/* ── OVERLAY mode — existing behaviour ───────────────── */

function applyPayload(payload) {
  if (currentMode !== 'overlay') return;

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
    paddingH    = null,
    maxLines    = 3,
  } = payload;

  textBox.innerHTML = clipToMaxLines(text, maxLines, payload.cursorLineIndex === -1);

  // Scroll anchoring:
  //   • Live typing (cursorLineIndex >= 0) — pin to BOTTOM so the newest line
  //     is always visible.
  //   • Pre-sliced page (cursorLineIndex === -1, e.g. marker jump / page nav)
  //     — pin to TOP so the marker / first page line is visible. If we left
  //     scrollTop pinned to the bottom, any in-box wrapping would push the
  //     marker off the top of the visible area.
  const pinToTop = payload.cursorLineIndex === -1;
  requestAnimationFrame(() => {
    textBox.scrollTop = pinToTop ? 0 : textBox.scrollHeight;
  });

  // max-height is controlled by CSS (100vh). Flexbox justify-content:flex-end
  // keeps text anchored to the bottom of the box, so overflow is clipped at
  // the top (old lines) — the newest lines are always visible.
  textBox.style.maxHeight = '';

  // Highlight mode: stretch the text-box to fill the entire window so the
  // green rectangle exactly matches the output window bounds.
  if (payload.highlightMode) {
    textBox.style.top            = '0';
    textBox.style.height         = '100%';
    textBox.style.outline        = '3px solid #00e5a0';
    textBox.style.outlineOffset  = '-3px';
  } else {
    textBox.style.top            = '';
    textBox.style.height         = '';
    textBox.style.outline        = '';
    textBox.style.outlineOffset  = '';
  }

  const { r, g, b } = hexToRgb(bgColor);
  const alpha = Math.min(1, Math.max(0, bgOpacity / 100));
  textBox.style.backgroundColor = `rgba(${r},${g},${b},${alpha})`;
  textBox.style.fontFamily      = `'${fontFamily}', serif`;
  textBox.style.fontSize        = `${fontSize}px`;
  textBox.style.color           = textColor;
  textBox.style.textAlign       = textAlign;
  textBox.style.direction       = direction;
  textBox.setAttribute('dir', direction);
  document.documentElement.setAttribute('dir', direction);
  textBox.style.fontWeight      = bold      ? 'bold'      : 'normal';
  textBox.style.fontStyle       = italic    ? 'italic'    : 'normal';
  textBox.style.textDecoration  = underline ? 'underline' : 'none';
  const phLT = (paddingH == null) ? padding : paddingH;
  textBox.style.padding         = `${padding}px ${phLT}px`;

  if (strokeWidth > 0) {
    textBox.style.webkitTextStroke = `${strokeWidth}px ${strokeColor}`;
    textBox.style.paintOrder       = 'stroke fill';
  } else {
    textBox.style.webkitTextStroke = '0px transparent';
    textBox.style.paintOrder       = 'fill stroke';
  }
}

/* ── PROMPTER mode — native DOM sync ─────────────────── */

let _lastHtml             = null;
let _lastPayload          = null;
let _lastLayoutKey        = '';
let manualSeq             = 0;   // counts manual moves of the offset; never reset
let _layout               = null; // LtFollowMotion layout of the script words
// Built only while a voice-follow run arms it; typing and zoom drags rebuild once they settle
const _layoutGate         = LtFollowMotion.createLayoutGate({ settleMs: 250 });
let _follow               = { on: false, word: null };
let _lastTs               = 0;
let _followBroken         = false; // set after the follow code throws; manual scrolling is unaffected

function followFailed(err) {
  if (_followBroken) return;
  _followBroken = true;
  _follow = { on: false, word: null };
  console.error('[voice-follow] disabled after error:', err);
}
let prompterScrollOffset  = 0;   // output owns this — source of truth
let _prompterSpeed        = 0;   // px per frame at 60 fps
let _prompterScale        = 1;   // cached composite scale
let _prompterRafId        = null;

function applyPrompterSync(payload) {
  if (currentMode !== 'prompter') return;
  if (!payload) return;
  _lastPayload = payload;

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
    editorHeight     = 0,
    editorPadding    = 0,
    editorPaddingH   = null,
    editorLineHeight = '1.6',
    prompterZoom     = 2.0
  } = payload;

  // Only rewrite the DOM when content actually changes — avoids layout thrash
  if (html !== _lastHtml) {
    prompterText.innerHTML = html;
    _lastHtml = html;
    _layoutGate.later(performance.now()); // typing: one re-measure once the text settles
  }

  // ── Scale ratio: how much wider is the output than the editor? ──
  const baseScale = editorWidth > 0 ? window.innerWidth / editorWidth : 1;
  const scale     = baseScale * prompterZoom;
  if (scale !== _prompterScale) _layoutGate.later(performance.now()); // a zoom drag settles first
  _prompterScale  = scale;
  // Sync arrives at 10 Hz: re-measure only when something that moves line breaks changed
  const layoutKey = [fontFamily, fontSize, bold, italic, direction, textAlign, editorPadding, editorPaddingH, editorLineHeight, window.innerWidth].join('|');
  if (layoutKey !== _lastLayoutKey) { _lastLayoutKey = layoutKey; _layoutGate.soon(performance.now()); }

  // ── Layout / sizing — proportional to editor ──
  prompterContainer.style.backgroundColor = bgColor;

  prompterText.style.fontFamily       = `'${fontFamily}', serif`;
  prompterText.style.color            = textColor;
  prompterText.style.fontSize         = `${Math.round(fontSize * scale)}px`;
  prompterText.style.lineHeight       = String(editorLineHeight);
  // Padding: vertical from editorPadding, horizontal from editorPaddingH (configurable)
  const _phP = editorPaddingH == null ? editorPadding : editorPaddingH;
  prompterText.style.padding          = `${Math.round(editorPadding * scale)}px ${Math.round(_phP * scale)}px`;
  prompterText.style.fontWeight       = bold      ? 'bold'      : 'normal';
  prompterText.style.fontStyle        = italic    ? 'italic'    : 'normal';
  prompterText.style.textDecoration   = underline ? 'underline' : 'none';

  // ── Direction & alignment ──
  prompterText.style.direction = direction;
  prompterText.setAttribute('dir', direction);
  prompterText.style.textAlign = textAlign;

  // ── Width: full window width so lines wrap at the same proportional point ──
  prompterText.style.width = `${window.innerWidth}px`;

  // ── Accept speed from control pitch slider ──
  _prompterSpeed = scrollSpeed;

  // ── Apply current scroll offset ──
  prompterText.style.transform = `translate3d(0, ${-prompterScrollOffset * scale}px, 0)`;
}

/* ── Voice follow: measure word boxes, glide to the followed word ── */

function rebuildLayout() {
  _layoutGate.built();
  const scale = _prompterScale || 1;
  const top0  = prompterText.getBoundingClientRect().top;
  const words = LtFollowWords.domWords(prompterText);
  const boxes = [];
  const range = document.createRange();
  for (const w of words) {
    let box = null;
    const r0 = w.ranges[0];
    if (r0) {
      try {
        range.setStart(r0.node, r0.start);
        range.setEnd(r0.node, r0.end);
        const rect = range.getClientRects()[0];
        if (rect) box = { top: (rect.top - top0) / scale, height: rect.height / scale };
      } catch (_e) { /* node changed under us: fall through to the fallback box */ }
    }
    // A word with no rect keeps indices aligned by sharing the previous word's box
    boxes.push(box || (boxes.length ? boxes[boxes.length - 1] : { top: 0, height: 0 }));
  }
  const prevCount = _layout ? _layout.count : null;
  _layout = LtFollowMotion.buildLayout(boxes);
  // Words were added or removed: a target numbered in the old script may point elsewhere now.
  if (prevCount !== null && _layout.count !== prevCount) _follow.word = null;
}

function noteManualMove() {
  manualSeq++;
  _follow.word = null; // a target chosen before this move is out of date
}

// Control arms the layout when a voice-follow run begins ({ arm: true }) and disarms it at the
// end; unarmed, the output measures nothing and reports no follow state.
function setFollowArmed(on) {
  _layoutGate.arm(on, performance.now());
  if (!on) {
    _layout = null;
    _follow = { on: false, word: null };
  }
}

function onPrompterFollow(msg) {
  if (!msg) return;
  if (typeof msg.arm === 'boolean') { setFollowArmed(msg.arm); return; }
  if (_followBroken || !LtFollowMotion.acceptFollow(msg, manualSeq)) return;
  _follow = { on: msg.on !== false, word: msg.on === false ? null : msg.word };
}

window.addEventListener('resize', () => {
  _layoutGate.soon(performance.now());
  if (_lastPayload && currentMode === 'prompter') applyPrompterSync(_lastPayload);
});
if (document.fonts) {
  if (document.fonts.addEventListener) {
    document.fonts.addEventListener('loadingdone', () => { _layoutGate.soon(performance.now()); });
  }
  if (document.fonts.ready) document.fonts.ready.then(() => { _layoutGate.soon(performance.now()); });
}

/* ── 60 fps RAF loop — advances offset by speed, broadcasts back ── */

function startPrompterRAF() {
  if (_prompterRafId) return;
  let _broadcastCounter = 0;

  function tick(ts) {
    const dt = Math.min(0.1, _lastTs ? (ts - _lastTs) / 1000 : 0);
    _lastTs = ts;
    const scale = _prompterScale || 1;
    const readingY = (window.innerHeight / 3) / scale;
    if (!_followBroken && _layoutGate.ready(performance.now())) {
      try { rebuildLayout(); } catch (e) { followFailed(e); }
    }

    if (_prompterSpeed !== 0) {
      noteManualMove();
      prompterScrollOffset += _prompterSpeed * 0.4;
      if (prompterScrollOffset < 0) prompterScrollOffset = 0;
      prompterText.style.transform = `translate3d(0, ${-prompterScrollOffset * _prompterScale}px, 0)`;
    } else if (!_followBroken && _follow.on && _follow.word != null && _layout && _layout.count > 0) {
      try {
        const word = Math.min(_follow.word, _layout.count - 1);
        const target = LtFollowMotion.followTarget(_layout, word, prompterScrollOffset, readingY);
        const next = LtFollowMotion.glide(prompterScrollOffset, target, dt, window.innerHeight / scale);
        if (next !== prompterScrollOffset) {
          prompterScrollOffset = next;
          prompterText.style.transform = `translate3d(0, ${-prompterScrollOffset * _prompterScale}px, 0)`;
        }
      } catch (e) { followFailed(e); }
    }

    // Broadcast offset back to control + edit at ~10 Hz (every 6 frames)
    if (++_broadcastCounter >= 6) {
      _broadcastCounter = 0;
      if (window.electronAPI && window.electronAPI.broadcastScrollOffset) {
        window.electronAPI.broadcastScrollOffset(prompterScrollOffset);
      }
      // Follow state only while armed. ok: false tells control the follow code broke here.
      if (_layoutGate.isArmed() && window.electronAPI && window.electronAPI.broadcastFollowState) {
        let state = null;
        if (!_followBroken) {
          try {
            state = {
              ok: true,
              word: _layout ? LtFollowMotion.wordAt(_layout, prompterScrollOffset + readingY) : null,
              manualSeq,
              words: _layout ? _layout.count : 0
            };
          } catch (e) { followFailed(e); }
        }
        if (_followBroken) state = { ok: false, word: null, manualSeq, words: 0 };
        try { window.electronAPI.broadcastFollowState(state); } catch (e) { followFailed(e); }
      }
    }

    _prompterRafId = requestAnimationFrame(tick);
  }
  _prompterRafId = requestAnimationFrame(tick);
}

function stopPrompterRAF() {
  if (_prompterRafId) { cancelAnimationFrame(_prompterRafId); _prompterRafId = null; }
}

/* ── Jump to a specific offset (marker jumps / cue points) ── */
function jumpToOffset(offset) {
  noteManualMove();
  prompterScrollOffset = Math.max(0, offset);
  prompterText.style.transform = `translate3d(0, ${-prompterScrollOffset * _prompterScale}px, 0)`;
  // Broadcast immediately so control/edit update
  if (window.electronAPI && window.electronAPI.broadcastScrollOffset) {
    window.electronAPI.broadcastScrollOffset(prompterScrollOffset);
  }
}

/* ── Mode switching ──────────────────────────────────── */

function setMode(mode) {
  currentMode = mode;
  if (mode === 'prompter') {
    textBox.style.display           = 'none';
    prompterContainer.style.display = 'block';
    _lastHtml = null; // force re-render on entry
    _layoutGate.soon(performance.now());
    _follow = { on: false, word: null };
    prompterScrollOffset = 0;
    _prompterSpeed       = 0;
    startPrompterRAF();
  } else {
    stopPrompterRAF();
    textBox.style.display           = 'block';
    prompterContainer.style.display = 'none';
    prompterText.innerHTML          = '';
    _lastHtml = null;
    _layout = null;
    _follow = { on: false, word: null };
  }
}

/* ── IPC listeners ───────────────────────────────────── */

if (window.electronAPI) {
  window.electronAPI.onOverlayUpdate(applyPayload);
  window.electronAPI.onPrompterSync(applyPrompterSync);
  window.electronAPI.onSetOutputMode(setMode);
  if (window.electronAPI.onPrompterFollow) window.electronAPI.onPrompterFollow(onPrompterFollow);

  // Control tells output to jump to a specific offset
  if (window.electronAPI.onSetOffset) {
    window.electronAPI.onSetOffset((offset) => {
      jumpToOffset(offset);
    });
  }

  // Control tells output to scroll a specific marker into view.
  // In prompter mode the anchor lives inside prompterText.
  if (window.electronAPI.onScrollToMarker) {
    window.electronAPI.onScrollToMarker((id) => {
      if (currentMode !== 'prompter') return;
      // Force layout so geometry is accurate after any recent innerHTML write
      void prompterText.offsetHeight;
      const anchor = prompterText.querySelector(`#lt-anchor-${id}`)
                  || document.getElementById(`lt-anchor-${id}`);
      if (!anchor) return;
      // Use getBoundingClientRect because the anchor is an inline empty span;
      // offsetTop on such elements is unreliable. The current transform on
      // prompterText is translateY(-offset*scale), so the difference between
      // anchor.top and prompterText.top in viewport coords equals
      // anchor_localTop * scale, regardless of the current scroll offset.
      const scale  = _prompterScale || 1;
      const aRect  = anchor.getBoundingClientRect();
      const pRect  = prompterText.getBoundingClientRect();
      const localTop = (aRect.top - pRect.top) / scale;
      const viewportU = window.innerHeight / scale;
      // Aim the marker about 1/3 from the top of the visible viewport
      const target = Math.max(0, localTop - viewportU / 3);
      jumpToOffset(target);
    });
  }
}
