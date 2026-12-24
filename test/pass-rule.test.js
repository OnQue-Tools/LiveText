'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { passes } = require('../scripts/lib/pass-rule');

const r = (o) => ({ score: 10, emptyLines: 0, wrongScriptLines: 0, forcedBreakLoss: 0, noiseWords: 0, ...o });

test('passes at the bar', () => { assert.ok(passes(r({ score: 21.8 }), 21.8).ok); });
test('one wrong-script line is allowed', () => { assert.ok(passes(r({ wrongScriptLines: 1 }), 20).ok); });
test('fails above the bar, on empty lines, on two wrong-script lines, on lost words, on noise words', () => {
  for (const bad of [{ score: 21.9 }, { emptyLines: 1 }, { wrongScriptLines: 2 }, { forcedBreakLoss: 1 }, { noiseWords: 1 }]) {
    const p = passes(r({ score: 21.8, ...bad }), 21.8);
    assert.strictEqual(p.ok, false, JSON.stringify(bad));
    assert.strictEqual(p.reasons.length, 1);
  }
});
test('a result with missing numbers fails', () => { assert.strictEqual(passes({}, 20).ok, false); });
