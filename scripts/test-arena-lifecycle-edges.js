'use strict';

const assert = require('node:assert/strict');
const { createArena } = require('../server/arena-simulation');
const {
  createFighterState, stepLifecycle, applyDamage, chooseSpawn,
  RESPAWN_DELAY
} = require('../server/arena-lifecycle');

const descriptor = { hp: 100, m: 1 };
const fighter = (id, team, extra = {}) => Object.assign(
  createFighterState({ id, team, descriptor }), { shield: 0 }, extra
);

// Identity rejection must be stable even while a fighter has spawn protection.
{
  const a = createFighterState({ id: 'a', team: 1, descriptor });
  const ally = createFighterState({ id: 'ally', team: 1, descriptor });
  const enemy = createFighterState({ id: 'enemy', team: 2, descriptor });
  assert.equal(applyDamage(ally, 10, a).reason, 'friendly_fire');
  assert.equal(applyDamage(a, 10, a).reason, 'self_hit');
  assert.equal(applyDamage(enemy, 10, a).reason, 'protected');
  assert.equal(enemy.hp, 100);
  assert.equal(enemy.calm, 0);
}

// A projectile owner may not be a full fighter object with maxHp.
{
  const victim = fighter('victim', 2, { hp: 1 });
  const source = { id: 'projectile-owner', team: 1, hp: 50 };
  assert.equal(applyDamage(victim, 10, source).killed, true);
  assert.equal(source.hp, 80);
  assert.ok(Number.isFinite(source.hp));

  const victim2 = fighter('victim2', 2, { hp: 1 });
  const source2 = { id: 'owner2', team: 1, hp: 95, d: { hp: 100 } };
  applyDamage(victim2, 10, source2);
  assert.equal(source2.hp, 100);

  const victim3 = fighter('victim3', 2, { hp: 1 });
  const killer = fighter('killer', 1, { hp: 90 });
  applyDamage(victim3, 10, killer);
  assert.equal(killer.hp, 100);
}

// Environmental damage without an owner remains valid.
{
  const target = fighter('environment-target', 2, { hp: 5 });
  const result = applyDamage(target, 10, null);
  assert.equal(result.killed, true);
  assert.equal(result.killerId, null);
  assert.equal(target.alive, false);
  assert.equal(target.dead, RESPAWN_DELAY);
}

// Invalid/negative regen cannot drain health or leave NaN behind.
{
  const f = fighter('regen', 1, { hp: 50 });
  stepLifecycle(f, 0.1, { regenPerSecond: -100 });
  assert.equal(f.hp, 50);
  stepLifecycle(f, 0.1, { regenPerSecond: NaN });
  assert.ok(f.hp > 50 && f.hp < 51);
  f.hp = NaN;
  stepLifecycle(f, 0.1);
  assert.ok(Number.isFinite(f.hp));
}

// A corrupt disconnected fighter cannot poison spawn-distance scoring.
{
  const arena = createArena();
  const me = fighter('me', 1);
  const corrupt = fighter('corrupt', 2, { x: NaN, z: 0 });
  const point = chooseSpawn(me, [me, corrupt], arena, () => 0.5);
  assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y) && Number.isFinite(point.z));
  assert.ok(Math.abs(point.x) <= 20 && Math.abs(point.z) <= 20);
  assert.notDeepEqual([point.x, point.z], [-22, -22]);
}

console.log('PASS: lifecycle edge cases (identity, rewards, environment, regen, spawn)');
