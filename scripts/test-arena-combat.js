'use strict';

const assert = require('node:assert/strict');
const { createArena } = require('../server/arena-simulation');
const { createFighterState } = require('../server/arena-lifecycle');
const { createMatchState, simulateMatchTick } = require('../server/arena-match');

const descriptor = { hp: 100, m: 0.93, rate: 0.9, q: ['Q', 9], e: ['E', 11] };
function runTicks(state, count, inputForTick = () => new Map()) {
  for (let i = 0; i < count; i++) {
    simulateMatchTick(state, inputForTick(i), 1 / 60, state.tick + 1);
  }
}

const red = createFighterState({ id: 'red', kind: 'exp', team: 1, descriptor });
const victim = createFighterState({ id: 'victim', kind: 'sin', team: 2, descriptor: { ...descriptor, m: 0.66 } });
red.x = -7; red.z = -8; red.face = 0;
victim.x = -7; victim.z = -2; victim.shield = 0;
const openArena = createArena({ blocks: [], walls: [] });
const redState = createMatchState({ fighters: [red, victim], arena: openArena });
runTicks(redState, 1, () => new Map([['red', { fire: true, mx: 0, mz: 0 }]]));
assert.equal(redState.effects[0].type, 'sprout');
runTicks(redState, 90);
assert.ok(victim.hp < victim.maxHp, 'red sprout travels and applies distance-scaled server damage');
assert.equal(redState.effects.length, 0, 'projectile is removed after a hit');

const blue = createFighterState({ id: 'blue', kind: 'sin', team: 1, descriptor: { ...descriptor, m: 0.66 } });
const blueVictim = createFighterState({ id: 'blue-victim', kind: 'exp', team: 2, descriptor });
blue.x = -7; blue.z = -8; blue.face = 0;
blueVictim.x = -7; blueVictim.z = -3; blueVictim.shield = 0;
const blueState = createMatchState({ fighters: [blue, blueVictim], arena: openArena });
runTicks(blueState, 1, () => new Map([['blue', { fire: true, mx: 0, mz: 0 }]]));
assert.equal(blueState.effects[0].type, 'whip');
runTicks(blueState, 40);
assert.ok(blueVictim.hp < blueVictim.maxHp,
  'blue whip resolves after its windup and applies server damage');
assert.equal(blueState.effects.length, 0);

const blockedRed = createFighterState({ id: 'blocked-red', kind: 'exp', team: 1, descriptor });
const behindWall = createFighterState({ id: 'behind-wall', kind: 'sin', team: 2, descriptor });
blockedRed.x = -7; blockedRed.z = -8; blockedRed.face = 0;
behindWall.x = -7; behindWall.z = -2; behindWall.shield = 0;
const wallArena = createArena({
  blocks: [{ x0: -8, x1: -6, z0: -5, z1: -4, h: 3 }],
  walls: []
});
const wallState = createMatchState({ fighters: [blockedRed, behindWall], arena: wallArena });
runTicks(wallState, 1, () => new Map([['blocked-red', { fire: true, mx: 0, mz: 0 }]]));
runTicks(wallState, 90);
assert.equal(behindWall.hp, behindWall.maxHp,
  'projectile cannot pass through a solid cover block');

const overheated = createFighterState({ id: 'overheated', kind: 'exp', team: 1, descriptor });
overheated.overheat = 1;
const blockedAttackState = createMatchState({ fighters: [overheated], arena: openArena });
runTicks(blockedAttackState, 1, () => new Map([['overheated', { fire: true }]]));
assert.equal(blockedAttackState.effects.length, 0,
  'red basic attack remains disabled during overheat');
console.log('PASS: server red sprout and blue whip attacks, damage and cover blocking');
