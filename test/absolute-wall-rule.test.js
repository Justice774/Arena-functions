'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MatchRoom, STEP_SECONDS } = require('../src/simulation');

const input = (seq, patch = {}) => ({
  seq, mx: 0, mz: 0, aimX: 10, aimZ: 0,
  attack: false, skillQ: false, skillE: false, jump: false, ...patch
});
const step = (room, count, start = 100) => {
  for (let i = 0; i < count; i++) room.step(STEP_SECONDS, start + i * 1000 / 60);
};

test('1/x wall blocks direct damage even when the attacker owns it', () => {
  const room = new MatchRoom({ id: 'absolute-wall-damage' });
  const owner = room.addPlayer({ id: 'owner', kind: 'inv', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 3, z: 0 });
  room.start();
  owner.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: owner.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: owner.y });
  const hp = target.hp;
  assert.equal(room.applyDamage({ attackerId: owner.id, targetId: target.id, amount: 20 }), false);
  assert.equal(target.hp, hp);
});

test('1/x wall blocks the wall owner own projectile', () => {
  const room = new MatchRoom({ id: 'absolute-wall-projectile' });
  const owner = room.addPlayer({ id: 'owner', kind: 'exp', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 3, z: 0 });
  room.start();
  owner.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: owner.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: owner.y });
  room.submitInput(owner.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  step(room, 80);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'sprout_hit'), false);
});

test('1/x wall blocks persistent field damage even when its owner cast the field first', () => {
  const room = new MatchRoom({ id: 'absolute-wall-field' });
  const owner = room.addPlayer({ id: 'owner', kind: 'exp', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: -1.2, z: 0 });
  room.start();
  owner.shield = 0; target.shield = 0;
  room.submitInput(owner.id, input(1, { aimX: -3, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.fields.length, 1);
  room.addBarrier({ ownerId: owner.id, x: -2.1, z: 0, nx: 1, nz: 0, half: 3, baseY: owner.y });
  const hp = target.hp;
  step(room, 110, 120);
  assert.equal(target.hp, hp);
  assert.equal(room.events.some(event => event.type === 'field_tick' && event.targetId === target.id), true);
});

test('1/x wall blocks the wall owner own sin whip before it reaches a target', () => {
  const room = new MatchRoom({ id: 'absolute-wall-whip' });
  const owner = room.addPlayer({ id: 'owner', kind: 'sin', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 3, z: 0 });
  room.start();
  owner.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: owner.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: owner.y });
  room.submitInput(owner.id, input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  step(room, 30);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'whip_hit' && event.targetId === target.id), false);
});


test('every class basic attack is blocked by its own 1/x wall', () => {
  for (const kind of ['root2', 'sin', 'sq', 'inv', 'exp', 'abs', 'tan']) {
    const room = new MatchRoom({ id: 'absolute-wall-' + kind });
    const owner = room.addPlayer({ id: 'owner', kind, x: -6, z: 0 });
    const target = room.addPlayer({ id: 'target', kind: 'root2', x: 6, z: 0 });
    room.start();
    owner.shield = 0; target.shield = 0;
    room.addBarrier({ ownerId: owner.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: owner.y });
    room.submitInput(owner.id, input(1, {
      aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }]
    }), 100);
    step(room, 100, 110);
    assert.equal(target.hp, target.maxHp, kind + ' attack must not pass through its owner wall');
  }
});
