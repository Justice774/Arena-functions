'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { stepGroundMovement, stepLeap } = require('../src/movement');

const emptyWorld = { blocked: () => false, groundAt: () => 0 };
const state = (overrides = {}) => ({ x: 0, y: 0, z: 0, vy: 0, ...overrides });

test('normalizes diagonal input exactly as the original updateFighter loop', () => {
  const out = stepGroundMovement(state(), { mx: 1, mz: 1, speed: 7.2, jumpWish: false }, emptyWorld, 1 / 60);
  assert.ok(Math.abs(out.x - 7.2 / Math.sqrt(2) / 60) < 1e-12);
  assert.ok(Math.abs(out.z - 7.2 / Math.sqrt(2) / 60) < 1e-12);
});

test('resolves X and Z collisions independently in the original order', () => {
  const world = { blocked: (x, z) => x > 0.05, groundAt: () => 0 };
  const out = stepGroundMovement(state(), { mx: 1, mz: 1, speed: 7.2, jumpWish: false }, world, 1 / 60);
  assert.equal(out.x, 0);
  assert.ok(out.z > 0);
});

test('allows an already trapped fighter to move out, matching the original escape rule', () => {
  let calls = 0;
  const world = { blocked: () => { calls++; return calls <= 2; }, groundAt: () => 0 };
  const out = stepGroundMovement(state(), { mx: 1, mz: 0, speed: 7.2, jumpWish: false }, world, 1 / 60);
  assert.ok(out.x > 0);
});

test('uses the original 9.5 jump impulse and 24 gravity per second', () => {
  const out = stepGroundMovement(state(), { mx: 0, mz: 0, speed: 7.2, jumpWish: true }, emptyWorld, 1 / 60);
  assert.equal(out.vy, 9.5 - 24 / 60);
  assert.equal(out.y, (9.5 - 24 / 60) / 60);
});

test('does not jump while above the ground contact tolerance', () => {
  const out = stepGroundMovement(state({ y: 0.2 }), { mx: 0, mz: 0, speed: 7.2, jumpWish: true }, emptyWorld, 1 / 60);
  assert.ok(out.vy < 0);
});

test('lands on raised platform height and clears vertical velocity', () => {
  const world = { blocked: () => false, groundAt: () => 1.4 };
  const out = stepGroundMovement(state({ y: 1.4, vy: -1 }), { mx: 0, mz: 0, speed: 7.2, jumpWish: false }, world, 1 / 60);
  assert.equal(out.y, 1.4);
  assert.equal(out.vy, 0);
  assert.equal(out.grounded, true);
});

test('preserves the original parabolic skill leap equation', () => {
  const out = stepLeap({ x0: 0, y0: 0, z0: 0, x1: 8, y1: 2, z1: -4, t: 0, T: 0.8 }, 0.4);
  assert.equal(out.x, 4);
  assert.equal(out.y, 7);
  assert.equal(out.z, -2);
  assert.equal(out.done, false);
});

test('finishes the leap at its exact target', () => {
  const out = stepLeap({ x0: 1, y0: 2, z0: 3, x1: 5, y1: 4, z1: 7, t: 0.71, T: 0.8 }, 0.1);
  assert.equal(out.x, 5);
  assert.equal(out.y, 4);
  assert.equal(out.z, 7);
  assert.equal(out.done, true);
});
