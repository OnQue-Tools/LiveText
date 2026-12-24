'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { align } = require('../scripts/lib/align');

test('align counts deletions and insertions', () => {
  const ops = align(['a', 'b', 'c', 'd'], ['a', 'c', 'd', 'e']);
  assert.deepStrictEqual(ops.map((o) => o.op), ['eq', 'del', 'eq', 'eq', 'ins']);
});

test('align reports indexes and substitutions', () => {
  const ops = align(['a', 'b'], ['a', 'x']);
  assert.deepStrictEqual(ops, [{ op: 'eq', r: 0, h: 0 }, { op: 'sub', r: 1, h: 1 }]);
  assert.deepStrictEqual(align(['a'], []), [{ op: 'del', r: 0, h: null }]);
  assert.deepStrictEqual(align([], ['a']), [{ op: 'ins', r: null, h: 0 }]);
  assert.deepStrictEqual(align([], []), []);
});
