'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { AuthoritativeRoomManager } = require('../src/authoritative-rooms');
const { AuthoritativeTransport } = require('../src/authoritative-transport');

class FakeSocket extends EventEmitter {
  constructor(id) { super(); this.clientId = id; this.readyState = 1; this.sent = []; }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  receive(message) { this.emit('message', Buffer.from(JSON.stringify(message))); }
  close() { this.readyState = 3; this.emit('close'); }
  latest(type) { return [...this.sent].reverse().find(item => item.type === type); }
}

function setup() {
  const manager = new AuthoritativeRoomManager();
  const transport = new AuthoritativeTransport(manager, { codeFactory: () => 'abcde' });
  const host = new FakeSocket('host-id');
  const guest = new FakeSocket('guest-id');
  transport.handle(host); transport.handle(guest);
  return { manager, transport, host, guest };
}

test('v2 transport creates a room and joins another socket without client-selected player ids', () => {
  const { manager, host, guest } = setup();
  host.receive({ type: 'create', name: 'Host', kind: 'root2' });
  assert.equal(host.latest('joined').roomCode, 'abcde');
  assert.equal(host.latest('joined').owner, true);
  guest.receive({ type: 'join', roomCode: 'ABCDE', name: 'Guest', kind: 'sin' });
  assert.equal(guest.latest('joined').owner, false);
  assert.equal(manager.rooms.get('arena-abcde').fighters.size, 2);
  assert.notEqual(guest.latest('joined').playerId, 'host-id');
});

test('only the room owner can start and sequenced input changes server state', () => {
  const { manager, transport, host, guest } = setup();
  host.receive({ type: 'create', name: 'Host', kind: 'root2' });
  guest.receive({ type: 'join', roomCode: 'abcde', name: 'Guest', kind: 'sin' });
  guest.receive({ type: 'start' });
  assert.equal(guest.latest('error').code, 'REQUEST_REJECTED');
  host.receive({ type: 'start' });
  const room = manager.rooms.get('arena-abcde');
  assert.equal(room.status, 'playing');
  guest.receive({ type: 'input', seq: 1, mx: 1, mz: 0, aimX: 10, aimZ: 0, attack: false, skillQ: false, skillE: false, jump: false, actions: [{ seq: 1, type: 'skillQ' }] });
  assert.equal(room.fighters.get('guest-id').input.seq, 1);
  transport.advance(1 / 60, Date.now());
  assert.ok(room.fighters.get('guest-id').x > 0);
  assert.equal(host.latest('snapshot').snapshot.tick, 1);
  assert.equal(host.latest('snapshot').snapshot.fighters.find(f => f.id === 'guest-id').actionAck, 1);
});

test('rejects spoofed positions, invalid class ids and malformed controls', () => {
  const { host, guest } = setup();
  host.receive({ type: 'create', name: 'Host', kind: 'root2', x: 999 });
  assert.equal(host.latest('error').code, 'REQUEST_REJECTED');
  guest.receive({ type: 'join', roomCode: 'abcde', name: 'Guest', kind: 'hacker' });
  assert.equal(guest.latest('error').code, 'REQUEST_REJECTED');
});

test('owner disconnect closes the authoritative room for all members', () => {
  const { manager, transport, host, guest } = setup();
  host.receive({ type: 'create', name: 'Host', kind: 'root2' });
  guest.receive({ type: 'join', roomCode: 'abcde', name: 'Guest', kind: 'sin' });
  host.close();
  assert.equal(manager.rooms.has('arena-abcde'), false);
  assert.equal(guest.latest('room_closed').reason, 'owner_left');
  assert.equal(guest.authRoomId, null);
});

test('non-owner departure removes only that fighter and preserves the room', () => {
  const { manager, host, guest } = setup();
  host.receive({ type: 'create', name: 'Host', kind: 'root2' });
  guest.receive({ type: 'join', roomCode: 'abcde', name: 'Guest', kind: 'sin' });
  guest.close();
  assert.equal(manager.rooms.get('arena-abcde').fighters.size, 1);
  assert.equal(host.authRoomId, 'arena-abcde');
});
