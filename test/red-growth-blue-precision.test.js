'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MatchRoom, STEP_SECONDS } = require('../src/simulation');

const input = (seq, patch = {}) => ({
  seq, mx: 0, mz: 0, aimX: 0, aimZ: 10,
  attack: false, skillQ: false, skillE: false, jump: false, ...patch
});
const step = (room, count, start = 100) => {
  for (let i = 0; i < count; i++) room.step(STEP_SECONDS, start + i * 1000 / 60);
};

test('eˣ basic sprout accelerates and deals distance-scaled damage on impact', () => {
  const room = new MatchRoom({ id: 'red-sprout' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -18, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: -15, z: 0 });
  room.start(); red.shield = 0; target.shield = 0;
  room.submitInput(red.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.projectiles[0].type, 'sprout');
  assert.ok(room.projectiles[0].speed > 5);
  step(room, 40, 120);
  const hit = room.events.find(event => event.type === 'sprout_hit');
  assert.ok(hit, 'sprout should reach the target');
  assert.ok(hit.damage > 5 && hit.damage <= 26);
  assert.ok(target.hp < target.maxHp);
});

test('eˣ Q creates a delayed growing field that pulses and disappears', () => {
  const room = new MatchRoom({ id: 'red-field' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 3, z: 0 });
  room.start(); red.shield = 0; target.shield = 0;
  room.submitInput(red.id, input(1, { aimX: 3, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.fields.length, 1);
  assert.equal(target.hp, target.maxHp);
  step(room, 60, 120);
  assert.ok(room.events.some(event => event.type === 'field_tick' && event.targetId === target.id));
  assert.ok(target.hp < target.maxHp);
  step(room, 105, 1200);
  assert.ok(room.snapshot().fields[0].radius > 2.8, 'field should approach its full radius before expiry');
  step(room, 30, 3000);
  assert.equal(room.fields.length, 0);
});

test('eˣ E has a speed surge followed by an attack-locking overheat', () => {
  const room = new MatchRoom({ id: 'red-surge' });
  const red = room.addPlayer({ id: 'red', kind: 'exp' });
  room.addPlayer({ id: 'target', kind: 'sin', x: 0, z: 4 });
  room.start(); red.shield = 0;
  room.submitInput(red.id, input(1, { actions: [{ seq: 1, type: 'skillE' }, { seq: 2, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(red.surge > 0, true);
  assert.equal(red.overheat > 0, true);
  assert.equal(room.projectiles.length, 0, 'cannot fire during the surge');
  step(room, 100, 120);
  assert.equal(red.surge, 0);
  assert.ok(red.overheat > 1.2);
  room.submitInput(red.id, input(2, { actions: [{ seq: 3, type: 'attack' }] }), 1800);
  room.step(STEP_SECONDS, 1810);
  assert.equal(room.projectiles.length, 0, 'cannot fire during overheat');
});

test('sin whip resolves after its telegraph and can be dodged before impact', () => {
  const room = new MatchRoom({ id: 'blue-whip-dodge' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 0, z: 3 });
  room.start(); blue.shield = 0; target.shield = 0;
  room.submitInput(blue.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.whips.length, 1);
  target.x = 3; target.z = 3;
  step(room, 20, 120);
  assert.equal(target.hp, target.maxHp);
  assert.ok(room.events.some(event => event.type === 'whip_end'));
});

test('sin whip hits only the first target in its narrow lane', () => {
  const room = new MatchRoom({ id: 'blue-whip-first' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 0, z: 0 });
  const first = room.addPlayer({ id: 'first', kind: 'root2', x: 0, z: 2 });
  const second = room.addPlayer({ id: 'second', kind: 'sq', x: 0, z: 4 });
  room.start(); blue.shield = 0; first.shield = 0; second.shield = 0;
  room.submitInput(blue.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  step(room, 20, 110);
  assert.ok(first.hp < first.maxHp);
  assert.equal(second.hp, second.maxHp);
});

test('sin directional Q arcs do not hit targets outside the aimed sector', () => {
  const room = new MatchRoom({ id: 'blue-q-sector' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 0, z: 0 });
  const outside = room.addPlayer({ id: 'outside', kind: 'root2', x: 3, z: 0 });
  room.start(); blue.shield = 0; outside.shield = 0;
  room.submitInput(blue.id, input(1, { aimX: 0, aimZ: 10, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  step(room, 100, 110);
  assert.equal(outside.hp, outside.maxHp);
  assert.ok(room.rings.length === 0);
});

test('sin directional Q remains blocked by a hostile wall', () => {
  const room = new MatchRoom({ id: 'blue-q-wall' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 0, z: 2 });
  room.start(); blue.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 1, nx: 1, nz: 0, half: 3, baseY: blue.y });
  room.submitInput(blue.id, input(1, { aimX: 0, aimZ: 10, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  step(room, 100, 110);
  assert.equal(target.hp, target.maxHp);
});

test('red and blue basic attacks use their new server cooldowns', () => {
  const room = new MatchRoom({ id: 'red-blue-cooldowns' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -10, z: 0 });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 10, z: 0 });
  room.start();
  room.submitInput(red.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.submitInput(blue.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(Math.abs(red.cooldowns.attack - 0.9) < 1e-10);
  assert.ok(Math.abs(blue.cooldowns.attack - 0.7) < 1e-10);
});

test('red Q is blocked by a hostile wall between the field and its target', () => {
  const room = new MatchRoom({ id: 'red-field-wall' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 3, z: 0 });
  room.start(); red.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: red.y });
  room.submitInput(red.id, input(1, { aimX: 3, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(room.fields[0].x < 0, 'Q placement must stop on the caster side of the wall');
  step(room, 70, 120);
  assert.equal(target.hp, target.maxHp);
});

test('red Q field is removed immediately when its owner dies', () => {
  const room = new MatchRoom({ id: 'red-field-owner-death' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -3, z: 0 });
  room.addPlayer({ id: 'target', kind: 'sin', x: 3, z: 0 });
  room.start(); red.shield = 0;
  room.submitInput(red.id, input(1, { aimX: 3, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.fields.length, 1);
  red.alive = false;
  step(room, 1, 120);
  assert.equal(room.fields.length, 0);
});

test('sin directional Q damages a target inside the aimed sector', () => {
  const room = new MatchRoom({ id: 'blue-q-inside-sector' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 0, z: 2 });
  room.start(); blue.shield = 0; target.shield = 0; target.y = blue.y;
  room.submitInput(blue.id, input(1, { aimX: 0, aimZ: 10, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.rings.length, 3, 'Q should create three directional arc bands');
  room.rings[0].t = 0.15;
  room.step(STEP_SECONDS, 120);
  assert.ok(target.hp < target.maxHp);
  assert.ok(room.events.some(event => event.type === 'ring_hit' && event.targetId === target.id));
});

test('combat snapshot publishes enough geometry to render red and blue telegraphs', () => {
  const room = new MatchRoom({ id: 'combat-snapshot' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -3, z: 0 });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 3, z: 0 });
  room.start(); red.shield = 0; blue.shield = 0;
  room.submitInput(red.id, input(1, { aimX: 0, aimZ: 5, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.submitInput(blue.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  const snapshot = room.snapshot();
  assert.equal(snapshot.fields.length, 1);
  assert.equal(snapshot.whips.length, 1);
  assert.ok(Number.isFinite(snapshot.fields[0].radius));
  assert.ok(Number.isFinite(snapshot.whips[0].angle));
  assert.equal(snapshot.fighters.find(f => f.id === red.id).surge, 0);
});

test('red E activation suppresses a simultaneous basic attack regardless of action order', () => {
  const room = new MatchRoom({ id: 'red-surge-action-order' });
  const red = room.addPlayer({ id: 'red', kind: 'exp' });
  room.start(); red.shield = 0;
  room.submitInput(red.id, input(1, { actions: [{ seq: 1, type: 'attack' }, { seq: 2, type: 'skillE' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(red.surge > 0, true);
  assert.equal(room.projectiles.length, 0);
  assert.equal(red.cooldowns.attack, 0, 'suppressed attack must not consume its cooldown');
});

test('sin directional Q arcs are occluded by solid arena platforms', () => {
  const room = new MatchRoom({ id: 'blue-q-platform-occlusion' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: -4.4, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 4.4, z: 0 });
  room.start(); blue.shield = 0; target.shield = 0;
  assert.equal(blue.y, target.y);
  room.submitInput(blue.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  step(room, 100, 110);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'ring_hit' && event.targetId === target.id), false);
});

test('red sprout projectile is stopped by an enemy wall', () => {
  const room = new MatchRoom({ id: 'red-sprout-wall' });
  const red = room.addPlayer({ id: 'red', kind: 'exp', x: -6, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: -3, z: 0 });
  room.start(); red.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: -4.5, z: 0, nx: 1, nz: 0, half: 3, baseY: red.y });
  room.submitInput(red.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  step(room, 50, 120);
  assert.equal(target.hp, target.maxHp);
  assert.ok(room.events.some(event => event.type === 'barrier_add'));
});

test('each sin Q wave hits only the first fighter in its direction', () => {
  const room = new MatchRoom({ id: 'blue-q-first-target' });
  const blue = room.addPlayer({ id: 'blue', kind: 'sin', x: 0, z: 0 });
  const first = room.addPlayer({ id: 'first', kind: 'root2', x: 0, z: 2 });
  const second = room.addPlayer({ id: 'second', kind: 'sq', x: 0, z: 3.2 });
  room.start(); blue.shield = 0; first.shield = 0; second.shield = 0;
  first.y = blue.y; second.y = blue.y;
  room.submitInput(blue.id, input(1, { aimX: 0, aimZ: 10, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  step(room, 100, 110);
  assert.ok(first.hp < first.maxHp);
  assert.equal(second.hp, second.maxHp);
});

test('red sprout raw damage increases with projectile travel distance', () => {
  const damageAt = distance => {
    const room = new MatchRoom({ id: 'red-range-' + distance });
    const red = room.addPlayer({ id: 'red', kind: 'exp', x: -18, z: 5 });
    const target = room.addPlayer({ id: 'target', kind: 'sin', x: -18 + distance, z: 5 });
    room.start(); red.shield = 0; target.shield = 0;
    room.submitInput(red.id, input(1, { aimX: 10, aimZ: 5, actions: [{ seq: 1, type: 'attack' }] }), 100);
    step(room, 80, 110);
    return room.events.find(event => event.type === 'sprout_hit')?.damage;
  };
  const closeDamage = damageAt(3);
  const farDamage = damageAt(9);
  assert.ok(Number.isFinite(closeDamage) && Number.isFinite(farDamage));
  assert.ok(farDamage > closeDamage);
});
