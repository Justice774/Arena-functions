'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { KINDS, kindDescriptor } = require('../server/arena-kinds');
const { createFighterState, applyDamage, stepLifecycle, RESPAWN_DELAY } = require('../server/arena-lifecycle');
const { createArena } = require('../server/arena-simulation');

const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
const start = html.indexOf('const KINDS=');
const end = html.indexOf('const POINT_AIM', start);
assert.ok(start >= 0 && end > start, 'browser KINDS table exists');
const expression = html.slice(start + 'const KINDS='.length, html.indexOf('};', start) + 1);
const browserKinds = vm.runInNewContext('(' + expression + ')');

assert.deepEqual(Object.keys(KINDS).sort(), Object.keys(browserKinds).sort());
for (const [kind, browser] of Object.entries(browserKinds)) {
  const server = kindDescriptor(kind);
  for (const key of ['hp','m','range','max','rate','delay']) {
    assert.equal(server[key], browser[key], kind + ' ' + key + ' matches browser descriptor');
  }
  assert.deepEqual(Array.from(server.q), Array.from(browser.q), kind + ' Q descriptor matches');
  assert.deepEqual(Array.from(server.e), Array.from(browser.e), kind + ' E descriptor matches');
  if (browser.fly !== undefined) assert.equal(server.fly, browser.fly, kind + ' projectile speed matches');
}

assert.equal(kindDescriptor('toString'), KINDS.root2,
  'prototype property names cannot escape the class descriptor table');

// All seven classes use their configured HP/damage multiplier and survive lifecycle respawn.
const arena = createArena();
for (const kind of Object.keys(KINDS)) {
  const descriptor = kindDescriptor(kind);
  const attacker = createFighterState({ id: 'attacker-' + kind, kind, team: 1, descriptor });
  const victim = createFighterState({ id: 'victim-' + kind, kind, team: 2, descriptor });
  assert.equal(victim.hp, descriptor.hp);
  victim.shield = 0;
  const hit = applyDamage(victim, 10, attacker);
  assert.ok(Math.abs(hit.damage - 10 * descriptor.m) < 1e-10, kind + ' damage multiplier');
  victim.hp = 1;
  attacker.hp = descriptor.hp - 10;
  assert.equal(applyDamage(victim, 1000, attacker).killed, true);
  assert.equal(attacker.hp, descriptor.hp, kind + ' kill reward cap');
  victim.dead = RESPAWN_DELAY;
  for (let i = 0; i < 30; i++) stepLifecycle(victim, 0.1, {
    fighters: [attacker, victim], arena, random: () => 0.5
  });
  assert.equal(victim.alive, true, kind + ' respawns after death');
  assert.equal(victim.hp, descriptor.hp);
}

console.log('PASS: seven server class descriptors match browser and lifecycle rules');
