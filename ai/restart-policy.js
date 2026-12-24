'use strict';
// Crash-loop guard: the maxCrashes-th crash inside windowMs means give up.
function createRestartPolicy({ maxCrashes = 3, windowMs = 60000 } = {}) {
  let crashes = [];
  return {
    onCrash(nowMs) {
      crashes = crashes.filter((t) => nowMs - t < windowMs);
      crashes.push(nowMs);
      return crashes.length >= maxCrashes ? 'give-up' : 'restart';
    },
    reset() { crashes = []; },
  };
}

module.exports = { createRestartPolicy };
