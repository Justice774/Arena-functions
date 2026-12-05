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

test('rejects malformed host replay events before relaying snapshots', () => {
  const base = { id: 'm1', m: 'frags', c: 0, l: 300, t: 0, o: 0, w: -1,
    r: [['host', 'root2', 'Host', 0]], f: [Array(17).fill(0)], e: [] };
  for (const event of [1, null, {}, true, [[1, 'a', 'push']], [[1, 'q', 'map', 0, 0, 0, 0, 0, 0, 0, 0]],
    [[1, 'a', 0, 0, 0, 0, 0, 0, 0, 0, {}]], [[1, 'h', 99, 10]], [[1, 'k', 0, 99]]]) {
    assert.equal(validatePresence({ g: { ...base, e: Array.isArray(event) && Array.isArray(event[0]) ? event : [event] } }, 'host'), null);
  }
  assert.ok(validatePresence({ g: { ...base, e: [[1, 'h', 0, 10], [2, 'k', -1, 0],
    [3, 'a', 0, 0, 1, 2, 3, 0, 0, 0, 0]] } }, 'host'));
});

test('accepts valid host action, hit, and kill event tuple shapes', () => {
  const game = { id: 'm1', m: 'frags', c: 0, l: 300, t: 0, o: 0, w: -1,
    r: [['host', 'root2', 'Host', 0], ['guest', 'root2', 'Guest', 1]],
    f: [Array(17).fill(0), Array(17).fill(0)],
    e: [[1, 'a', 0, 0, 1, 2, 3, 0, 0, 0, 0], [2, 'h', 1, 12], [3, 'k', 0, 1]] };
  assert.deepEqual(validatePresence({ g: game }, 'host').g, game);
});

test('rejects replay event sequence numbers outside the match safety bound', () => {
  const base = { id: 'm1', m: 'frags', c: 0, l: 300, t: 0, o: 0, w: -1,
    r: [['host', 'root2', 'Host', 0]], f: [Array(17).fill(0)], e: [] };
  assert.ok(validatePresence({ g: { ...base, e: [[1e9, 'h', 0, 1]] } }, 'host'));
  assert.equal(validatePresence({ g: { ...base, e: [[1e9 + 1, 'h', 0, 1]] } }, 'host'), null);
  assert.equal(validatePresence({ g: { ...base, e: [[Number.MAX_SAFE_INTEGER, 'h', 0, 1]] } }, 'host'), null);
});


test('bounds optional host snapshot revisions when supplied', () => {
  const base = { id: 'm1', m: 'frags', c: 0, l: 300, t: 0, o: 0, w: -1,
    r: [['host', 'root2', 'Host', 0]], f: [Array(17).fill(0)], e: [] };
  assert.ok(validatePresence({ g: { ...base, v: 1 } }, 'host'));
  for (const v of [0, -1, 1.5, 1e9 + 1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(validatePresence({ g: { ...base, v } }, 'host'), null);
  }
});


test('validates optional guest input sequence used for latency acknowledgements', () => {
  const valid = { m: 'match-1', mx: 0, mz: 0, a: 1, f: 0, x: 0, y: 0, z: 0, q: 0, e: 0, j: 0, p: 42 };
  assert.deepEqual(validatePresence({ inp: valid }, 'client'), { inp: valid, host: false });
  for (const p of [0, -1, 1.5, 1e9 + 1, Number.MAX_SAFE_INTEGER]) {
    assert.equal(validatePresence({ inp: { ...valid, p } }, 'client'), null);
  }
});

test('validates host acknowledgement rows in snapshots', () => {
  const base = { id: 'm1', m: 'frags', c: 0, l: 300, t: 0, o: 0, w: -1,
    r: [['host', 'root2', 'Host', null]], f: [Array(17).fill(0)], e: [] };
  assert.ok(validatePresence({ g: { ...base, a: [['guest-id', 42]] } }, 'host'));
  for (const a of [null, [['guest-id', 0]], [['guest-id', 1.5]], [['guest-id', 1e9 + 1]], [['x'.repeat(65), 2]], Array(9).fill(['id', 1])]) {
    assert.equal(validatePresence({ g: { ...base, a } }, 'host'), null);
  }
});
