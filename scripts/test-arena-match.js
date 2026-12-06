'use strict';

const assert = require('node:assert/strict');
const { createFighterState } = require('../server/arena-lifecycle');
const {
  createMatchState, simulateMatchTick, serializeMatchState
} = require('../server/arena-match');

const descriptor = { hp: 100, m: 1, speed: 1 };
const player = createFighterState({ id: 'player-1', kind: 'exp', team: 1, descriptor });
const bot = createFighterState({ id: 'bot-1', kind: 'sin', team: 2, bot: true, descriptor });
const state = createMatchState({
  fighters: [player, bot],
  botInput: () => ({ mx: 0, mz: 1, aiming: false, jump: false })
});

const startX = player.x;
const startZ = bot.z;
simulateMatchTick(state, new Map([
  ['player-1', { mx: 1, mz: 0, aiming: false, jump: false }]
]), 1 / 60, 1);
assert.ok(player.x > startX, 'server match tick applies participant movement');
assert.ok(bot.z > startZ, 'bot input is produced on the server');
assert.equal(state.tick, 1);
assert.equal(state.elapsed, 1 / 60);

const snapshot = serializeMatchState(state);
assert.equal(snapshot.fighters.length, 2);
assert.equal(snapshot.fighters[0].id, 'player-1');
assert.equal(snapshot.fighters[0].maxHp, 100);
assert.equal('d' in snapshot.fighters[0], false,
  'snapshot does not expose mutable class descriptor objects');

player.alive = false;
player.dead = 0.01;
const beforeRespawnX = player.x;
simulateMatchTick(state, new Map(), 1 / 60, 2);
assert.equal(player.alive, true, 'dead player respawns when server timer expires');
assert.notEqual(player.x, beforeRespawnX, 'respawn selects a new valid spawn point');
assert.equal(player.vx, 0, 'respawn tick does not also apply stale movement');

assert.throws(() => createMatchState({ fighters: [player, { ...player }] }), TypeError,
  'duplicate fighter ids are rejected');
assert.throws(() => simulateMatchTick(state, new Map(), 0.2, 3), RangeError);
state.finished = true;
const tick = state.tick;
simulateMatchTick(state, new Map(), 1 / 60, 4);
assert.equal(state.tick, tick, 'finished match no longer advances');
console.log('PASS: server match tick composition, bots, snapshots and respawn');
