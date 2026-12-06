'use strict';

const assert = require('node:assert/strict');
const { ArenaRoom, MAX_ROOM_PLAYERS } = require('../server/arena-room');

const room = new ArenaRoom({ id: 'arena-abc12', ownerId: 'owner' });
assert.equal(room.addPlayer('owner', { nick: 'Host', kind: 'exp' }), true);
assert.equal(room.addPlayer('guest', { nick: 'Guest', kind: 'sin' }), true);
assert.equal(room.ownerId, 'owner');
assert.equal(room.startMatch('guest', { bots: [] }), false,
  'only the room owner may start a match');

const botRoster = Array.from({ length: 20 }, (_, i) => ({
  kind: ['root2','sin','sq','inv','exp','abs','tan'][i % 7],
  name: 'Bot ' + i
}));
const matchId = room.startMatch('owner', {
  mode: 'frags', coop: true, difficulty: 2, goal: 7, bots: botRoster
});
assert.equal(typeof matchId, 'string');
assert.equal(room.match.matchId, matchId);
assert.equal(room.match.fighters.length, MAX_ROOM_PLAYERS,
  'server caps the roster at ten total fighters');
assert.equal(room.match.fighters[0].team, 1);
assert.equal(room.match.fighters[1].team, 1);
assert.equal(room.match.fighters[2].team, 2);
assert.equal(room.runtime.players.size, 2);
assert.equal(room.addPlayer('late', { kind: 'root2' }), false,
  'players cannot silently join a running match');

const input = {
  seq: 0, mx: 1, mz: 0, aiming: false, fire: false,
  aim: { x: 0, y: 0, z: 0 }, q: 0, e: 0, jump: 0
};
assert.equal(room.submitInput('owner', input, 0), true);
assert.equal(room.submitInput('owner', { ...input, seq: 0 }, 1), false,
  'duplicate input sequence is rejected by room runtime');
room.advance(0);
const advanced = room.advance(51);
assert.ok(advanced.steps >= 1);
assert.ok(advanced.snapshot);
assert.equal(advanced.snapshot.state.matchId, matchId);
assert.equal(advanced.snapshot.players.length, 2);

room.match.finished = true;
const nextMatchId = room.startMatch('owner', { mode: 'time', bots: [] });
assert.ok(nextMatchId && nextMatchId !== matchId,
  'room owner can restart after the previous match has finished');
assert.equal(room.runtime.players.size, 2);

assert.equal(room.removePlayer('owner'), true);
assert.equal(room.ownerId, 'guest', 'ownership transfers without making a player the simulation host');
assert.ok(room.runtime, 'match runtime survives the original owner disconnecting');
room.advance(68);
assert.equal(room.removePlayer('guest'), true);
assert.equal(room.stopped, true, 'empty room shuts down its server runtime');

const capacity = new ArenaRoom({ id: 'arena-cap10' });
for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
  assert.equal(capacity.addPlayer('p' + i), true);
}
assert.equal(capacity.addPlayer('p-overflow'), false);
capacity.stop();
console.log('PASS: server room ownership, 10-player cap, authoritative match start, inputs and owner disconnect');
