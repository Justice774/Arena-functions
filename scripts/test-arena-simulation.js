'use strict';

const assert = require('node:assert/strict');
const { createArena, stepMovement } = require('../server/arena-simulation');

const arena = createArena();
function fighter(overrides = {}) {
  return {
    x: -8, y: 0, z: -8, vx: 0, vy: 0, vz: 0, face: 0,
    alive: true, kind: 'root2', d: { speed: 1 },
    boost: 0, guard: 0, held: 0, surge: 0, overheat: 0,
    ...overrides
  };
}

const walking = fighter();
stepMovement(walking, { mx: 1, mz: 0 }, 1 / 60, arena);
assert.ok(walking.x > -8, 'server movement advances a fighter from input');
assert.ok(walking.vx > 0, 'server computes authoritative velocity');
assert.ok(Math.abs(walking.face - Math.PI / 2) < 1e-9, 'movement updates facing');

const diagonal = fighter();
stepMovement(diagonal, { mx: 1, mz: 1 }, 1 / 60, arena);
const diagonalDistance = Math.hypot(diagonal.x + 8, diagonal.z + 8);
assert.ok(diagonalDistance <= 7.2 / 60 + 1e-6, 'diagonal movement is normalized');

const modifiers = fighter({ boost: 1, guard: 1, held: 1 });
stepMovement(modifiers, { mx: 1, mz: 0 }, 1 / 60, arena);
const expected = 7.2 * 1.45 * 0.7 * 0.15 / 60;
assert.ok(Math.abs(modifiers.x + 8 - expected) < 1e-5, 'boost, guard and held modifiers compose');

const redSurge = fighter({ kind: 'exp', surge: 1, overheat: 0 });
stepMovement(redSurge, { mx: 1, mz: 0 }, 1 / 60, arena);
assert.ok(redSurge.x + 8 > 7.2 / 60, 'red surge movement multiplier is applied');


const easyBot = fighter({ bot: true, difficulty: 0 });
stepMovement(easyBot, { mx: 1, mz: 0 }, 1 / 60, arena);
assert.ok(Math.abs(easyBot.x + 8 - 5 / 60) < 1e-6,
  'easy bot movement uses its own slower speed instead of medium difficulty');

const jump = fighter();
stepMovement(jump, { mx: 0, mz: 0, jump: true }, 1 / 60, arena);
assert.ok(jump.y > 0 && jump.vy > 0, 'grounded jump starts with server gravity');

const leap = fighter({ leap: { t: 0, T: 1, x0: -8, z0: -8, x1: -4, z1: -8, y0: 0, y1: 0 } });
stepMovement(leap, { mx: 0, mz: 0 }, 0.05, arena);
assert.ok(leap.x > -8 && leap.y > 0, 'server advances sampled leap arc');

const dash = fighter({ dash: { t: 0, a: Math.PI / 2, b: Math.PI / 2, dur: 0.34, speed: 26 } });
stepMovement(dash, { mx: 0, mz: 0 }, 1 / 60, arena);
assert.ok(dash.x > -8 && dash.vx > 20, 'server applies dash movement independently of client frame rate');

const coverApproach = fighter({ x: -5.4, y: 0, z: 0 });
stepMovement(coverApproach, { mx: 1, mz: 0 }, 0.1, arena);
assert.ok(coverApproach.x < -5.0,
  'server movement cannot tunnel through the central raised cover');

const boundary = fighter({ x: 23.2, y: 0, z: 8 });
stepMovement(boundary, { mx: 1, mz: 0 }, 0.1, arena);
assert.ok(boundary.x <= 23.401,
  'server movement clamps fighters to the arena boundary');

const wallArena = createArena({ walls: [
  { x: -6, z: -8, nx: 1, nz: 0, half: 3, baseY: 0, h: 2.6 }
] });
const wallApproach = fighter({ x: -7.2, y: 0, z: -8 });
stepMovement(wallApproach, { mx: 1, mz: 0 }, 0.1, wallArena);
assert.ok(wallApproach.x < -6.7,
  'server movement respects temporary vertical walls');

const frozen = fighter({ alive: false });
stepMovement(frozen, { mx: 1, mz: 0 }, 1 / 60, arena);
assert.equal(frozen.x, -8, 'dead fighters do not move');

assert.throws(() => stepMovement(fighter(), { mx: 1 }, 0.2, arena), RangeError,
  'large frame deltas are rejected; the room runtime must supply fixed ticks');

console.log('PASS: server fighter movement, normalized input, modifiers, red surge, jump, leap, dash and dead-state handling');
