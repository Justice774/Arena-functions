'use strict';

const assert = require('node:assert/strict');
const { ArenaRoom } = require('../server/arena-room');

const room = new ArenaRoom({ id: 'arena-resume', ownerId: 'owner' });
assert.equal(room.addPlayer('owner', { nick: 'Owner' }), true);
assert.equal(room.addPlayer('guest', { nick: 'Guest' }), true);
assert.equal(room.transferOwnership('owner', 'guest'), true,
  'a connected participant can become owner while the disconnected owner is reserved');
assert.equal(room.ownerId, 'guest');
assert.equal(room.transferOwnership('owner', 'guest'), false,
  'a former owner cannot reclaim ownership implicitly when its connection returns');
assert.equal(room.players.has('owner'), true,
  'ownership handoff does not delete the disconnected player reservation');
assert.equal(room.removePlayer('owner'), true,
  'the expired reservation can later be removed normally');
assert.equal(room.ownerId, 'guest');
room.stop();
console.log('PASS: reconnect ownership handoff preserves disconnected players without reclaiming room ownership');
