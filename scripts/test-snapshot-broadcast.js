'use strict';

const assert = require('node:assert/strict');
const { broadcastSnapshot, MAX_SNAPSHOT_BUFFERED_BYTES } = require('../server/snapshot-broadcast');

function client(bufferedAmount = 0, ack = 0) {
  return {
    readyState: 1,
    bufferedAmount,
    lastEventAck: ack,
    sent: [],
    send(message) { this.sent.push(message); }
  };
}

const slow = client(MAX_SNAPSHOT_BUFFERED_BYTES + 1);
const healthy = client();
const acknowledged = client(0, 4);
const acknowledgedPeer = client(0, 4);
const behindWindow = client(0, 2);
const healthyPeer = client();
const closed = client();
closed.readyState = 3;
const room = { clients: new Set([slow, healthy, healthyPeer, acknowledged, acknowledgedPeer, behindWindow, closed]) };

const first = {
  type: 'server_state', roomId: 'arena-test', tick: 100, serverTime: 5000,
  players: [], state: {
    matchId: 'match-test',
    fighters: [{ id: 'fighter-1', x: 1, y: 0, z: 2 }],
    events: [{ seq: 4, type: 'a' }, { seq: 5, type: 'q' }]
  }
};

const firstMetrics = broadcastSnapshot(room, first, { measure: true });
assert.equal(firstMetrics.sent, 5, 'all healthy sockets receive the snapshot');
assert.equal(firstMetrics.skippedBuffered, 1, 'the congested socket is counted as skipped');
assert.equal(firstMetrics.serializationCount, 2, 'serialization is performed once per equivalent event-ack group');
assert.ok(firstMetrics.serializedBytes > 0, 'telemetry reports serialized payload bytes');
assert.ok(firstMetrics.durationMs >= firstMetrics.serializationMs, 'broadcast timing includes serialization');
assert.equal(slow.sent.length, 0, 'a congested socket is not given another snapshot');
assert.equal(healthy.sent.length, 1, 'healthy socket receives the current snapshot');
assert.equal(acknowledged.sent.length, 1);
assert.equal(acknowledgedPeer.sent.length, 1);
assert.equal(acknowledged.sent[0], acknowledgedPeer.sent[0],
  'clients with the same nonzero event acknowledgement share one filtered serialization');
assert.equal(healthyPeer.sent.length, 1);
assert.equal(closed.sent.length, 0, 'closed sockets are ignored');
assert.equal(healthy.sent[0], healthyPeer.sent[0],
  'clients with the same event acknowledgement share one serialized snapshot');
assert.equal(healthy.sent[0], behindWindow.sent[0],
  'different acknowledgements before the retained event window share the same unfiltered snapshot');
const healthyPayload = JSON.parse(healthy.sent[0]);
const ackPayload = JSON.parse(acknowledged.sent[0]);
assert.equal(first.state.events.length, 2,
  'per-client event filtering does not mutate the authoritative snapshot');
assert.deepEqual(healthyPayload.snapshot.state.events.map(e => e.seq), [4, 5]);
assert.deepEqual(ackPayload.snapshot.state.events.map(e => e.seq), [5],
  'each client receives only events newer than its own acknowledgement');

// The slow client drains. The next broadcast must be the newest complete world,
// not a replay of every skipped intermediate snapshot.
slow.bufferedAmount = 0;
const newest = {
  ...first,
  tick: 160,
  serverTime: 6000,
  state: { ...first.state, fighters: [{ id: 'fighter-1', x: 9, y: 0, z: 7 }],
    events: [{ seq: 5, type: 'q' }, { seq: 6, type: 'e' }] }
};
broadcastSnapshot(room, newest);
assert.equal(slow.sent.length, 1, 'slow socket resumes when its send queue drains');
const recovered = JSON.parse(slow.sent[0]);
assert.equal(recovered.snapshot.tick, 160, 'recovery sends the latest tick, not an old queued tick');
assert.deepEqual(recovered.snapshot.state.fighters[0], { id: 'fighter-1', x: 9, y: 0, z: 7 },
  'recovery snapshot contains the current authoritative world');
assert.deepEqual(recovered.snapshot.state.events.map(e => e.seq), [5, 6],
  'recovery includes the still-unacknowledged event window');



// With no combat events, acknowledgement values are irrelevant and all clients
// must share a single serialization.
const emptyA = client(0, 0), emptyB = client(0, 900);
const emptySnapshot = { ...first, state: { ...first.state, events: [] } };
broadcastSnapshot({ clients: new Set([emptyA, emptyB]) }, emptySnapshot);
assert.equal(emptyA.sent[0], emptyB.sent[0],
  'clients with different acknowledgements share an event-free snapshot');

const unmeasured = broadcastSnapshot({ clients: new Set([client()]) }, first);
assert.equal(unmeasured.serializedBytes, 0,
  'payload byte counting stays disabled on the normal non-profiling path');
assert.equal(unmeasured.serializationCount, 1);

console.log('PASS: slow snapshot recovery and shared serialization across equivalent event windows');
