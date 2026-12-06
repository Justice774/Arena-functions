'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDefaultArenaBlocks, groundAt, blocked, solidAt } = require('../src/arena-world');

const blocks = createDefaultArenaBlocks();

test('reconstructs the exact arena block count and central platforms', () => {
  assert.equal(blocks.length, 16);
  assert.ok(blocks.some(b => b.x0 === -4.5 && b.x1 === 4.5 && b.z0 === -4.5 && b.z1 === 4.5 && b.h === 1.2));
  assert.ok(blocks.some(b => b.x0 === -2.5 && b.x1 === 2.5 && b.z0 === -2.5 && b.z1 === 2.5 && b.h === 2.4));
});

test('uses the original player footprint and current-height platform rule', () => {
  assert.equal(groundAt(0, 0, 0.55, 10, blocks), 2.4);
  assert.equal(groundAt(0, 0, 0.55, 1, blocks), 1.2);
  assert.equal(groundAt(8, 8, 0.55, 10, blocks), 0);
});

test('blocks overlap with raised blocks only when the block is above the fighter', () => {
  assert.equal(blocked(0, 0, 0, 0.55, blocks, []), true);
  assert.equal(blocked(0, 0, 2.5, 0.55, blocks, []), false);
});

test('dynamic walls block movement inside their finite horizontal and vertical bounds', () => {
  const wall = { x: 0, z: 0, nx: 1, nz: 0, half: 3, h: 2.6 };
  assert.equal(blocked(0.1, 0, 1, 0.55, [], [wall]), true);
  assert.equal(blocked(0.1, 4, 1, 0.55, [], [wall]), false);
  assert.equal(blocked(0.1, 0, 3, 0.55, [], [wall]), false);
});

test('projectile solid checks stop at own and hostile walls equally', () => {
  const own = { x: 0, z: 0, nx: 1, nz: 0, half: 3, h: 2.6, owner: 'a' };
  const hostile = { ...own, owner: 'b' };
  assert.equal(solidAt(0.1, 1, 0, own.owner, [], [own]), true);
  assert.equal(solidAt(0.1, 1, 0, own.owner, [], [hostile]), true);
});


test('raised 1/x walls only block movement and projectiles within their vertical span', () => {
  const wall = { x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: 2.4, h: 5 };
  assert.equal(blocked(0.1, 0, 0, 0.55, [], [wall]), false, 'a ground-level fighter fits below the wall');
  assert.equal(blocked(0.1, 0, 2.4, 0.55, [], [wall]), true, 'a fighter on the wall platform is blocked');
  assert.equal(blocked(0.1, 0, 5, 0.55, [], [wall]), false, 'a fighter above the wall is not blocked');
  assert.equal(solidAt(0.1, 1, 0, 'owner', [], [wall]), false, 'a low projectile can pass below the wall');
  assert.equal(solidAt(0.1, 3, 0, 'owner', [], [wall]), true, 'a projectile crossing the wall height is blocked');
  assert.equal(solidAt(0.1, 5, 0, 'owner', [], [wall]), false, 'a projectile above the wall can pass');
});
