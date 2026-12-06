'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { segmentBlockedByBarrier, segmentBlockedByAnyBarrier } = require('../src/arena-geometry');

const wall = { x: 0, z: 0, nx: 1, nz: 0, half: 3, h: 2.6 };

test('blocks a segment crossing the barrier', () =>
  assert.equal(segmentBlockedByBarrier({x:-2,y:1,z:0},{x:2,y:1,z:0},wall), true));
test('does not block a segment beyond either end', () =>
  assert.equal(segmentBlockedByBarrier({x:-2,y:1,z:4},{x:2,y:1,z:4},wall), false));
test('does not block a segment above the barrier', () =>
  assert.equal(segmentBlockedByBarrier({x:-2,y:4,z:0},{x:2,y:4,z:0},wall), false));
test('does not block a segment that does not cross the plane', () =>
  assert.equal(segmentBlockedByBarrier({x:1,y:1,z:-2},{x:2,y:1,z:2},wall), false));
test('supports non-unit wall normals', () =>
  assert.equal(segmentBlockedByBarrier({x:-2,y:1,z:0},{x:2,y:1,z:0},{...wall,nx:5}), true));
test('rejects malformed geometry without throwing', () =>
  assert.equal(segmentBlockedByBarrier({x:0,y:0,z:0},{x:1,y:1,z:1},{...wall,nx:0,nz:0}), false));
test('blocks contact exactly at the finite wall endpoint', () =>
  assert.equal(segmentBlockedByBarrier({x:-1,y:1,z:3},{x:1,y:1,z:3},wall), true));
test('blocks a segment that starts on the wall plane and moves away', () =>
  assert.equal(segmentBlockedByBarrier({x:0,y:1,z:0},{x:2,y:1,z:0},wall), true));
test('does not block a parallel segment beside the wall', () =>
  assert.equal(segmentBlockedByBarrier({x:0.1,y:1,z:-2},{x:0.1,y:1,z:2},wall), false));
test('blocks a path travelling along the wall when it overlaps the finite wall', () =>
  assert.equal(segmentBlockedByBarrier({x:0,y:1,z:-5},{x:0,y:1,z:5},wall), true));
test('does not block a path travelling along the wall outside its finite extent', () =>
  assert.equal(segmentBlockedByBarrier({x:0,y:1,z:4},{x:0,y:1,z:5},wall), false));
test('respects the wall bottom and top heights', () => {
  assert.equal(segmentBlockedByBarrier({x:-2,y:-1,z:0},{x:2,y:-1,z:0},wall), false);
  assert.equal(segmentBlockedByBarrier({x:-2,y:3,z:0},{x:2,y:3,z:0},wall), false);
  assert.equal(segmentBlockedByBarrier({x:-2,y:2,z:0},{x:2,y:2,z:0},{...wall,baseY:1.5,topY:2.5}), true);
});
test('blocks attacks through every barrier, including attacks created by the wall owner', () => {
  const own = {...wall, owner:'attacker'};
  const hostile = {...wall, x:1, owner:'enemy'};
  const origin = {x:-2,y:1,z:0}, target = {x:2,y:1,z:0};
  assert.equal(segmentBlockedByAnyBarrier(origin,target,[own],'attacker'), true);
  assert.equal(segmentBlockedByAnyBarrier(origin,target,[hostile],'attacker'), true);
  assert.equal(segmentBlockedByAnyBarrier(origin,target,[own,hostile],'attacker'), true);
});
test('treats ownerless barriers as hostile when no attacker is supplied', () =>
  assert.equal(segmentBlockedByAnyBarrier({x:-2,y:1,z:0},{x:2,y:1,z:0},[wall]), true));
test('invalid barrier collections fail closed without throwing', () =>
  assert.equal(segmentBlockedByAnyBarrier({x:0,y:0,z:0},{x:1,y:1,z:1},null), false));
