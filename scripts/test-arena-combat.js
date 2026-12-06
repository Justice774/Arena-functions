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
victim.x = -6.2; victim.z = -2; victim.shield = 0; // 0.8 units off the red projectile centerline
const openArena = createArena({ blocks: [], walls: [] });
const redState = createMatchState({ fighters: [red, victim], arena: openArena });
runTicks(redState, 1, () => new Map([['red', { fire: true, mx: 0, mz: 0 }]]));
assert.equal(redState.effects[0].type, 'sprout');
assert.equal(redState.events[0].type, 'a', 'server records basic attacks for client visuals');
assert.equal(redState.events[0].fighterId, 'red');
runTicks(redState, 90);
assert.ok(victim.hp < victim.maxHp, 'red sprout travels and applies distance-scaled server damage');
const redHit = redState.events.find(event => event.type === 'h');
assert.ok(redHit, 'red damage is emitted as a server-confirmed visual event');
assert.equal(redHit.targetId, 'victim');
assert.equal(redHit.sourceId, 'red');
assert.ok(redHit.damage > 0);
assert.equal(redState.effects.length, 0, 'projectile is removed after a hit');

const blue = createFighterState({ id: 'blue', kind: 'sin', team: 1, descriptor: { ...descriptor, m: 0.66 } });
const blueVictim = createFighterState({ id: 'blue-victim', kind: 'exp', team: 2, descriptor });
blue.x = -7; blue.z = -8; blue.face = 0;
blueVictim.x = -6.6; blueVictim.z = -3; blueVictim.shield = 0; // roughly 0.77 units off the blue whip centerline
const blueState = createMatchState({ fighters: [blue, blueVictim], arena: openArena });
runTicks(blueState, 1, () => new Map([['blue', { fire: true, mx: 0, mz: 0 }]]));
assert.equal(blueState.effects[0].type, 'whip');
runTicks(blueState, 40);
assert.ok(blueVictim.hp < blueVictim.maxHp,
  'blue whip resolves after its windup and applies server damage');
assert.ok(blueState.events.some(event => event.type === 'h' && event.targetId === 'blue-victim'),
  'blue damage is emitted as a server-confirmed visual event');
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

const redCaster = createFighterState({ id: 'red-caster', kind: 'exp', team: 1, descriptor });
const fieldTarget = createFighterState({ id: 'field-target', kind: 'sin', team: 2, descriptor });
redCaster.x = -7; redCaster.z = -8; redCaster.face = 0;
fieldTarget.x = -7; fieldTarget.z = -3; fieldTarget.shield = 0;
const fieldState = createMatchState({ fighters: [redCaster, fieldTarget], arena: openArena });
runTicks(fieldState, 1, () => new Map([['red-caster', {
  q: true, aim: { x: -7, y: 0, z: -3 }, aiming: true
}]]));
assert.equal(fieldState.effects[0].type, 'field');
assert.equal(fieldState.events[0].type, 'q', 'server records Q casts for client visuals');
runTicks(fieldState, 200);
assert.ok(fieldTarget.hp < fieldTarget.maxHp,
  'red Q field applies periodic server damage at its growing radius');
assert.equal(fieldState.effects.length, 0, 'red Q field expires on the server');

const redBooster = createFighterState({ id: 'red-booster', kind: 'exp', team: 1, descriptor });
const redEState = createMatchState({ fighters: [redBooster], arena: openArena });
runTicks(redEState, 1, () => new Map([['red-booster', { e: true }]]));
assert.equal(redBooster.surge, 1.6);
assert.equal(redBooster.overheat, 3);
assert.equal(redBooster.keep, 4);
assert.equal(redEState.events[0].type, 'e', 'server records E casts for client visuals');

const blueCaster = createFighterState({ id: 'blue-caster', kind: 'sin', team: 1, descriptor });
const waveTarget = createFighterState({ id: 'wave-target', kind: 'exp', team: 2, descriptor });
blueCaster.x = -7; blueCaster.z = -8; blueCaster.face = 0;
waveTarget.x = -7; waveTarget.z = -4; waveTarget.shield = 0;
const waveState = createMatchState({ fighters: [blueCaster, waveTarget], arena: openArena });
runTicks(waveState, 1, () => new Map([['blue-caster', { q: true }]]));
assert.equal(waveState.effects.length, 3, 'blue Q creates three server wave fronts');
runTicks(waveState, 40);
assert.ok(waveTarget.hp < waveTarget.maxHp,
  'blue Q waves resolve server-side and apply damage');

const blueGuard = createFighterState({ id: 'blue-guard', kind: 'sin', team: 1, descriptor });
const guardState = createMatchState({ fighters: [blueGuard], arena: openArena });
runTicks(guardState, 1, () => new Map([['blue-guard', { e: true }]]));
assert.equal(blueGuard.shield, 1.3);
assert.equal(blueGuard.boost, 1.3);


const rootAttacker = createFighterState({ id: 'root', kind: 'root2', team: 1, descriptor });
const rootTarget = createFighterState({ id: 'root-target', kind: 'exp', team: 2, descriptor });
rootAttacker.x = -7; rootAttacker.z = -8; rootAttacker.face = 0;
rootTarget.x = -7; rootTarget.z = -5.5; rootTarget.shield = 0;
const rootState = createMatchState({ fighters: [rootAttacker, rootTarget], arena: openArena });
runTicks(rootState, 1, () => new Map([['root', { fire: true }]]));
assert.equal(rootState.effects[0].type, 'triangle');
runTicks(rootState, 30);
assert.ok(rootTarget.hp < rootTarget.maxHp,
  'root2 triangle basic attack hits and damages along its forward lane');

const squareAttacker = createFighterState({ id: 'square', kind: 'sq', team: 1, descriptor: { ...descriptor, m: 0.88 } });
const squareTarget = createFighterState({ id: 'square-target', kind: 'sin', team: 2, descriptor });
squareAttacker.x = -7; squareAttacker.z = -8; squareAttacker.face = 0;
squareTarget.x = -7; squareTarget.z = -3; squareTarget.shield = 0;
const squareState = createMatchState({ fighters: [squareAttacker, squareTarget], arena: openArena });
runTicks(squareState, 1, () => new Map([['square', {
  fire: true, aim: { x: -7, y: 0, z: -3 }, aiming: true
}]]));
assert.equal(squareState.effects[0].type, 'zone');
runTicks(squareState, 40);
assert.ok(squareTarget.hp < squareTarget.maxHp,
  'square basic attack resolves its delayed ground zone and damages inside it');


const rootQ = createFighterState({ id: 'root-q', kind: 'root2', team: 1, descriptor });
const cageTarget = createFighterState({ id: 'cage-target', kind: 'sin', team: 2, descriptor });
rootQ.x = -7; rootQ.z = -8;
cageTarget.x = -7; cageTarget.z = -3; cageTarget.shield = 0;
const cageState = createMatchState({ fighters: [rootQ, cageTarget], arena: openArena });
runTicks(cageState, 1, () => new Map([['root-q', {
  q: true, aim: { x: -7, y: 0, z: -3 }, aiming: true
}]]));
assert.equal(cageState.effects[0].type, 'cage');
runTicks(cageState, 75);
assert.ok(cageTarget.hp < cageTarget.maxHp,
  'root2 Q cage holds and damages enemies at its cast point');

const rootE = createFighterState({ id: 'root-e', kind: 'root2', team: 1, descriptor });
const rootEState = createMatchState({ fighters: [rootE], arena: openArena });
runTicks(rootEState, 1, () => new Map([['root-e', { e: true }]]));
assert.equal(rootE.squared, 2, 'root2 E primes two empowered triangle attacks');

const squareQ = createFighterState({ id: 'square-q', kind: 'sq', team: 1, descriptor });
const leapTarget = createFighterState({ id: 'leap-target', kind: 'sin', team: 2, descriptor });
squareQ.x = -7; squareQ.z = -8;
leapTarget.x = -7; leapTarget.z = -3; leapTarget.shield = 0;
const leapState = createMatchState({ fighters: [squareQ, leapTarget], arena: openArena });
runTicks(leapState, 1, () => new Map([['square-q', {
  q: true, aim: { x: -7, y: 0, z: -3 }, aiming: true
}]]));
assert.ok(squareQ.leap, 'square Q begins a server-owned leap trajectory');
runTicks(leapState, 60);
assert.equal(squareQ.leap, null, 'square Q completes its fixed-duration leap');
assert.ok(leapTarget.hp < leapTarget.maxHp,
  'square Q landing applies radial server damage');

const squareE = createFighterState({ id: 'square-e', kind: 'sq', team: 1, descriptor });
const squareEState = createMatchState({ fighters: [squareE], arena: openArena });
runTicks(squareEState, 1, () => new Map([['square-e', { e: true }]]));
assert.equal(squareE.guard, 2.5, 'square E applies the damage-reduction guard');


const inverse = createFighterState({ id: 'inverse', kind: 'inv', team: 1, descriptor });
inverse.x = -7; inverse.z = -8;
const inverseState = createMatchState({ fighters: [inverse], arena: openArena });
runTicks(inverseState, 1, () => new Map([['inverse', {
  q: true, aim: { x: -7, y: 0, z: -3 }, aiming: true
}]]));
assert.ok(inverse.z > -4 && inverse.z < -2.5,
  'inverse Q teleports to the last reachable point along aim');

const wallCaster = createFighterState({ id: 'wall-caster', kind: 'inv', team: 1, descriptor });
wallCaster.x = -7; wallCaster.z = -8; wallCaster.face = 0;
const wallCastState = createMatchState({ fighters: [wallCaster], arena: openArena });
runTicks(wallCastState, 1, () => new Map([['wall-caster', { e: true }]]));
assert.equal(wallCastState.arena.walls.length, 1, 'inverse E creates a server-owned temporary wall');
assert.equal(wallCastState.arena.geometry.blocked(-7, -5.6, 0), true,
  'new wall immediately participates in server collision geometry');
runTicks(wallCastState, 250);
assert.equal(wallCastState.arena.walls.length, 0, 'temporary wall expires after its lifetime');

const absolute = createFighterState({ id: 'absolute', kind: 'abs', team: 1, descriptor });
const absorbState = createMatchState({ fighters: [absolute], arena: openArena });
runTicks(absorbState, 1, () => new Map([['absolute', { q: true }]]));
assert.equal(absolute.absorb, 1.5, 'absolute Q enables damage-to-healing conversion');

const dasher = createFighterState({ id: 'dasher', kind: 'abs', team: 1, descriptor });
const dashTarget = createFighterState({ id: 'dash-target', kind: 'exp', team: 2, descriptor });
dasher.x = -7; dasher.z = -8; dasher.face = 0;
dashTarget.x = -7; dashTarget.z = -6.5; dashTarget.shield = 0;
const dashState = createMatchState({ fighters: [dasher, dashTarget], arena: openArena });
runTicks(dashState, 1, () => new Map([['dasher', { e: true }]]));
assert.ok(dasher.dash, 'absolute E starts the server dash');
assert.ok(dashTarget.hp < dashTarget.maxHp, 'absolute dash damages nearby enemies server-side');

const tangent = createFighterState({ id: 'tangent', kind: 'tan', team: 1, descriptor });
const pillarTarget = createFighterState({ id: 'pillar-target', kind: 'sin', team: 2, descriptor });
tangent.x = -7; tangent.z = -8; tangent.face = 0;
pillarTarget.x = -7; pillarTarget.z = -5.3; pillarTarget.shield = 0;
const pillarState = createMatchState({ fighters: [tangent, pillarTarget], arena: openArena });
runTicks(pillarState, 1, () => new Map([['tangent', { q: true }]]));
assert.ok(pillarState.effects.length > 0, 'tangent Q creates delayed server pillar zones');
runTicks(pillarState, 60);
assert.ok(pillarTarget.hp < pillarTarget.maxHp, 'tangent Q pillars damage targets server-side');

const tangentE = createFighterState({ id: 'tangent-e', kind: 'tan', team: 1, descriptor });
const tangentEState = createMatchState({ fighters: [tangentE], arena: openArena });
runTicks(tangentEState, 1, () => new Map([['tangent-e', { e: true }]]));
assert.equal(tangentE.echo, 4, 'tangent E enables the echo status');


const puller = createFighterState({ id: 'puller', kind: 'inv', team: 1, descriptor });
const pulledTarget = createFighterState({ id: 'pulled-target', kind: 'exp', team: 2, descriptor });
puller.x = -7; puller.z = -8; puller.face = 0;
pulledTarget.x = -7; pulledTarget.z = -3; pulledTarget.shield = 0;
const pullState = createMatchState({ fighters: [puller, pulledTarget], arena: openArena });
runTicks(pullState, 1, () => new Map([['puller', { fire: true }]]));
assert.ok(pulledTarget.hp < pulledTarget.maxHp, 'inverse basic attack hitscan applies server damage');
assert.ok(pulledTarget.z < -3, 'successful inverse hit pulls the target toward its owner');

const spearOwner = createFighterState({ id: 'spear-owner', kind: 'abs', team: 1, descriptor });
const spearTarget = createFighterState({ id: 'spear-target', kind: 'exp', team: 2, descriptor });
spearOwner.x = -7; spearOwner.z = -8; spearOwner.face = 0;
spearTarget.x = -7; spearTarget.z = -3; spearTarget.shield = 0;
const spearState = createMatchState({ fighters: [spearOwner, spearTarget], arena: openArena });
runTicks(spearState, 1, () => new Map([['spear-owner', { fire: true }]]));
assert.equal(spearState.effects.length, 2, 'absolute basic attack creates two diverging spears');
runTicks(spearState, 60);
assert.ok(spearTarget.hp < spearTarget.maxHp, 'absolute spears travel and hit on the server');

const tangentBasic = createFighterState({ id: 'tangent-basic', kind: 'tan', team: 1, descriptor });
const tangentBasicTarget = createFighterState({ id: 'tangent-basic-target', kind: 'exp', team: 2, descriptor });
tangentBasic.x = -7; tangentBasic.z = -8; tangentBasic.face = 0;
tangentBasicTarget.x = -7; tangentBasicTarget.z = -5.3; tangentBasicTarget.shield = 0;
const tangentBasicState = createMatchState({ fighters: [tangentBasic, tangentBasicTarget], arena: openArena });
runTicks(tangentBasicState, 1, () => new Map([['tangent-basic', { fire: true }]]));
assert.ok(tangentBasicState.effects.length > 0, 'tangent basic attack creates delayed pillar effects');
runTicks(tangentBasicState, 60);
assert.ok(tangentBasicTarget.hp < tangentBasicTarget.maxHp,
  'tangent basic attack pillars damage targets server-side');

console.log('PASS: all seven classes have server-side basic attacks and Q/E ability slices');
