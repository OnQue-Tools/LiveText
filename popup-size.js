'use strict';
// Height for a popup window: the wanted height, but never taller than the display's work area
// (above the taskbar) minus a margin, and never shorter than a usable minimum.
const MIN_HEIGHT = 300;
function popupHeight(wanted, workAreaHeight, margin) {
  if (!Number.isFinite(workAreaHeight) || workAreaHeight <= 0) return wanted;
  return Math.max(MIN_HEIGHT, Math.min(wanted, workAreaHeight - (margin || 0)));
}
module.exports = { popupHeight };
