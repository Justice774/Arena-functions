'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { isBoundedJson, validatePresence, safePathname } = require('../protocol');

test('malformed protocol-relative URL is rejected without throwing', () => {
  assert.equal(safePathname('//'), null);
  assert.equal(safePathname('/'), '/');
  assert.equal(safePathname('/ws'), '/ws');
});

test('rejects deeply nested JSON and oversized structures', () => {
  let deep = {};
  let cursor = deep;
  for (let i = 0; i < 12; i++) cursor = cursor.next = {};
  assert.equal(isBoundedJson(deep), false);
  assert.equal(isBoundedJson({ a: 'x'.repeat(5000) }), false);
});

test('validates client input types and ranges', () => {
  const valid = { m: 'match-1', mx: 1, mz: 0, a: 1, f: 0, x: 2, y: 0, z: -2, q: 0, e: 0, j: 1 };
  assert.deepEqual(validatePresence({ inp: valid }, 'client'), { inp: valid, host: false });
  assert.equal(validatePresence({ inp: { ...valid, mx: { nope: true } } }, 'client'), null);
  assert.equal(validatePresence({ inp: { ...valid, surprise: true } }, 'client'), null);
});

test('guests cannot publish game snapshots and hosts cannot publish input', () => {
  const validGame = { id: 'm1', m: 'frags', c: 0, l: 300, t: 0, o: 0, w: -1,
    r: [['host', 'root2', 'Host', null]], f: [Array(17).fill(0)], e: [] };
  assert.deepEqual(validatePresence({ g: validGame }, 'host'), { g: validGame, host: true });
  assert.equal(validatePresence({ g: validGame }, 'client'), null);
  assert.equal(validatePresence({ inp: { bad: true } }, 'host'), null);
});

test('rejects object nicknames before they reach browser String conversion', () => {
  assert.equal(validatePresence({ nick: { toString: 'boom' } }, 'client'), null);
  assert.deepEqual(validatePresence({ nick: 'Игрок', kind: 'root2' }, 'client'),
    { nick: 'Игрок', kind: 'root2', host: false });
});

test('accepts initial presence placeholders without treating them as live input', () => {
  assert.deepEqual(validatePresence({ nick: 'Guest', kind: 'root2', inp: null, g: null }, 'client'),
    { nick: 'Guest', kind: 'root2', host: false });
  assert.deepEqual(validatePresence({ nick: 'Host', kind: 'root2', inp: null, g: null }, 'host'),
    { nick: 'Host', kind: 'root2', host: true });
});

test('clamps out-of-range aim coordinates without dropping valid input', () => {
  const input = { m: 'match-1', mx: 0, mz: 0, a: 1, f: 1,
    x: 116, y: -35, z: -140, q: 0, e: 0, j: 0 };
  const result = validatePresence({ inp: input }, 'client');
  assert.deepEqual(result.inp, { ...input, x: 100, y: -20, z: -100 });
});
