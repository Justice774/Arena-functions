'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AuthoritativeRoomManager } = require('../src/authoritative-rooms');

const player = (id, patch = {}) => ({ id, name: id, kind: 'root2', ...patch });
const input = (seq, patch = {}) => ({ seq, mx: 1, mz: 0, aimX: 10, aimZ: 0, attack: false, skillQ: false, skillE: false, jump: false, ...patch });

test('creates a server-owned room and admits up to ten humans', () => {
  const manager = new AuthoritativeRoomManager();
  manager.createRoom({ roomId: 'arena-abcde', player: player('p0') });
  for (let i = 1; i < 10; i++) manager.joinRoom('arena-abcde', player('p' + i));
  assert.equal(manager.rooms.get('arena-abcde').fighters.size, 10);
  assert.throws(() => manager.joinRoom('arena-abcde', player('p10')), /full/i);
});

test('only the room owner can add bots and start the match', () => {
  const manager = new AuthoritativeRoomManager();
  manager.createRoom({ roomId: 'arena-owner', player: player('host') });
  manager.joinRoom('arena-owner', player('guest'));
  assert.throws(() => manager.startRoom('arena-owner', 'guest'), /owner/i);
  assert.throws(() => manager.addBot('arena-owner', 'guest', { id: 'bot' }), /owner/i);
  manager.addBot('arena-owner', 'host', { id: 'bot' });
  assert.equal(manager.startRoom('arena-owner', 'host'), true);
  assert.throws(() => manager.joinRoom('arena-owner', player('late')), /started/i);
});

test('routes sequenced inputs into the server simulation and publishes snapshots', () => {
  const manager = new AuthoritativeRoomManager();
  const room = manager.createRoom({ roomId: 'arena-input', player: player('host', { x: 8, z: 8 }) });
  manager.startRoom('arena-input', 'host');
  assert.equal(manager.submitInput('arena-input', 'host', input(1), 100), true);
  assert.equal(manager.submitInput('arena-input', 'host', input(1), 101), false);
  assert.equal(manager.advance(1 / 60, 110), 1);
  assert.ok(room.fighters.get('host').x > 8);
  assert.equal(manager.snapshot('arena-input').tick, 1);
});

test('prevents one player from joining two rooms simultaneously', () => {
  const manager = new AuthoritativeRoomManager();
  manager.createRoom({ roomId: 'arena-first', player: player('p1') });
  manager.createRoom({ roomId: 'arena-second', player: player('p2') });
  assert.throws(() => manager.joinRoom('arena-second', player('p1')), /already assigned/i);
});

test('owner departure closes the room and releases every player id', () => {
  const manager = new AuthoritativeRoomManager();
  manager.createRoom({ roomId: 'arena-leave', player: player('host') });
  manager.joinRoom('arena-leave', player('guest'));
  assert.equal(manager.leaveRoom('arena-leave', 'host'), true);
  assert.equal(manager.rooms.has('arena-leave'), false);
  assert.equal(manager.playerRooms.has('guest'), false);
  manager.createRoom({ roomId: 'arena-rejoin', player: player('guest') });
});

test('room capacity is bounded', () => {
  const manager = new AuthoritativeRoomManager({ maxRooms: 1 });
  manager.createRoom({ roomId: 'arena-one', player: player('p1') });
  assert.throws(() => manager.createRoom({ roomId: 'arena-two', player: player('p2') }), /capacity/i);
});
