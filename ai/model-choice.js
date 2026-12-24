'use strict';
// Which offline models a language offers, and which one is the default. UMD: module.exports in
// Node, globalThis.LtModelChoice in the browser.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.LtModelChoice = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  // Real-time ratio limits (2 threads): at or under `fits` is fine, at or under `tight` is marginal.
  const SPEED = { fits: 0.4, tight: 0.7 };
  const SPEED_RANK = { fits: 0, tight: 1, unknown: 2, slow: 3 };

  function speedLabel(ratio) {
    if (typeof ratio !== 'number' || !Number.isFinite(ratio)) return 'unknown';
    if (ratio <= SPEED.fits) return 'fits';
    if (ratio <= SPEED.tight) return 'tight';
    return 'slow';
  }

  // A model the app can run now: installed, installed with an update waiting, or withdrawn but still installed.
  function usable(view) {
    return !!view && (view.status === 'installed' || view.status === 'update' || view.status === 'withdrawn');
  }

  function offlineChoices(views, code) {
    if (!Array.isArray(views)) return [];
    return views.filter((v) => usable(v) && v.facts && v.facts.languages &&
      Object.prototype.hasOwnProperty.call(v.facts.languages, code));
  }

  function rank(c) {
    return Object.prototype.hasOwnProperty.call(SPEED_RANK, c.speed) ? SPEED_RANK[c.speed] : SPEED_RANK.unknown;
  }

  // The saved id if it is a candidate; otherwise best speed, then lower memory, then id.
  function pickDefaultModel(candidates, savedId) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    if (savedId && candidates.some((c) => c.id === savedId)) return savedId;
    const mem = (c) => (typeof c.memoryMB === 'number' ? c.memoryMB : Infinity);
    const sorted = candidates.slice().sort((a, b) =>
      rank(a) - rank(b) || (mem(a) - mem(b) || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return sorted[0].id;
  }

  return { SPEED, speedLabel, usable, offlineChoices, pickDefaultModel };
});
