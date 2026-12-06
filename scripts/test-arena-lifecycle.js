'use strict';

const assert = require('node:assert/strict');
const { createArena } = require('../server/arena-simulation');
const {
  createFighterState, stepLifecycle, applyDamage, respawnFighter,
  RESPAWN_DELAY, SPAWN_SHIELD_SECONDS
} = require('../server/arena-lifecycle');

const descriptor = { hp: 100, m: 0.93, speed: 1 };
const attacker = createFighterState({ id: 'a', kind: 'exp', team: 1, descriptor });
const target = createFighterState({ id: 'b', kind: 'sin', team: 2, descriptor: { hp: 100, m: 0.66 } });
assert.equal(attacker.hp, 100);
assert.equal(attacker.shield, SPAWN_SHIELD_SECONDS);

assert.equal(applyDamage(target, 20, attacker).reason, 'protected',
  'spawn shield rejects damage');
target.shield = 0;
let hit = applyDamage(target, 20, attacker);
assert.equal(hit.damage, 20 * descriptor.m);
assert.equal(target.hp, 100 - hit.damage);
assert.equal(target.calm, 5);
assert.equal(attacker.calm, 5, 'damage pauses regen for both fighters');

target.calm = 0;
target.hp = 50;
stepLifecycle(target, 0.1);
assert.ok(target.hp > 50, 'health regenerates after calm timer expires');
target.guard = 1;
hit = applyDamage(target, 20, attacker);
assert.ok(Math.abs(hit.damage - 20 * descriptor.m * 0.35) < 1e-9,
  'guard reduces incoming damage');
target.guard = 0;
target.absorb = 1;
const beforeAbsorb = target.hp;
hit = applyDamage(target, 20, attacker);
assert.equal(hit.absorbed, true);
assert.equal(target.hp, beforeAbsorb + 10, 'absorb converts half damage into healing');

target.absorb = 0;
target.hp = 5;
attacker.hp = 60;
hit = applyDamage(target, 20, attacker);
assert.equal(hit.killed, true);
assert.equal(target.alive, false);
assert.equal(target.dead, RESPAWN_DELAY);
assert.equal(target.deaths, 1);
assert.equal(attacker.kills, 1);
assert.equal(attacker.hp, 90, 'kill heals attacker by 30');

const arena = createArena();
for (let i = 0; i < 29; i++) {
  stepLifecycle(target, 0.1, { fighters: [attacker, target], arena, random: () => 0.5 });
}
assert.equal(target.alive, false, 'respawn waits for the full death timer');
stepLifecycle(target, 0.1, { fighters: [attacker, target], arena, random: () => 0.5 });
assert.equal(target.alive, true);
assert.equal(target.hp, target.maxHp);
assert.equal(target.shield, SPAWN_SHIELD_SECONDS);
assert.equal(target.vx, 0);
assert.ok(Math.abs(target.x) <= 23.5 && Math.abs(target.z) <= 23.5);

const respawned = createFighterState({ id: 'c', descriptor });
respawnFighter(respawned, [attacker, target, respawned], arena, () => 0.5);
assert.equal(respawned.alive, true);

const friendly = createFighterState({ id: 'c2', team: 1, descriptor });
friendly.shield = 0;
attacker.shield = 0;
assert.equal(applyDamage(friendly, 20, attacker).reason, 'friendly_fire');
assert.equal(applyDamage(attacker, 20, attacker).reason, 'self_hit',
  'a fighter cannot damage itself through the shared damage resolver');
const unassignedTeam = createFighterState({ id: 'solo', descriptor });
assert.equal(unassignedTeam.team, null, 'missing team identity must not silently become team zero');
unassignedTeam.shield = 0;
assert.equal(applyDamage(unassignedTeam, 10, attacker).applied, true,
  'unassigned fighters are not accidentally treated as teammates');
const overflowTarget = createFighterState({ id: 'overflow', team: 2, descriptor });
overflowTarget.shield = 0;
assert.equal(applyDamage(overflowTarget, Number.MAX_VALUE, { ...attacker, d: { m: 2 } }).reason, 'invalid_damage');
assert.equal(overflowTarget.hp, overflowTarget.maxHp, 'overflowing damage is rejected without corrupting health');

const blocked = createFighterState({ id: 'd', team: 2, descriptor });
blocked.shield = 0;
assert.equal(applyDamage(blocked, 20, attacker, { canHit: () => false }).reason, 'blocked');

const bot = createFighterState({ id: 'bot', team: 2, bot: true, descriptor });
bot.shield = 0;
hit = applyDamage(bot, 20, { ...attacker, bot: true }, { botDamageScale: [0.55, 0.75, 1], difficulty: 1 });
assert.ok(Math.abs(hit.damage - 20 * descriptor.m * 0.75) < 1e-9,
  'bot damage difficulty multiplier is applied');
const defaultBotTarget = createFighterState({ id: 'bot-default', team: 2, descriptor });
defaultBotTarget.shield = 0;
hit = applyDamage(defaultBotTarget, 20, { ...attacker, bot: true });
assert.ok(Math.abs(hit.damage - 20 * descriptor.m * 0.75) < 1e-9,
  'bot damage uses the medium-difficulty default when no explicit scale is supplied');

assert.throws(() => stepLifecycle(target, 0.2), RangeError);
console.log('PASS: server fighter creation, regen, damage modifiers, death, respawn and spawn selection');
