'use strict';

const assert = require('node:assert/strict');
const { AuthoritativeRoom } = require('../server/authoritative-room');

const lastInputs = new Map();
const accepted = new Map();
const rejected = new Map();
const room = new AuthoritativeRoom({
  roomId: 'arena-network-chaos',
  tickRate: 60,
  snapshotRate: 20,
  inputTimeoutMs: 250,
  initialState: {},
  simulateTick(state, inputs, dt, tick) {
    for (const [id, input] of inputs) {
      const row = lastInputs.get(id) || { mx: 0, maxMx: 0, ticks: 0, qEdges: 0 };
      row.mx = input.mx;
      row.maxMx = Math.max(row.maxMx, input.mx);
      row.ticks++;
      if (input.q) row.qEdges++;
      lastInputs.set(id, row);
    }
  }
});

for (let i = 0; i < 10; i++) {
  const id = 'p' + i;
  assert.equal(room.addPlayer(id), true);
  accepted.set(id, 0);
  rejected.set(id, 0);
}

const queue = [];
const delays = [0, 35, 90, 180, 320, 500, 900];
let seq = 0;
for (let frame = 0; frame <= 600; frame += 2) {
  const sentAt = frame * (1000 / 60);
  for (let i = 0; i < 10; i++) {
    const id = 'p' + i;
    if (i === 6 && frame > 120) continue; // client disappears mid-match
    seq++;
    // Deterministic packet loss, jitter, reordering and a persistently stale link.
    if (i === 3 && seq % 5 === 0) continue;
    if (i === 7 && seq % 4 === 0) continue;
    let delayMs = 0;
    if (i === 1) delayMs = [80, 90, 100, 110][(frame / 2) % 4];
    if (i === 2) delayMs = frame % 22 === 0 ? 900 : 45;
    if (i === 4) delayMs = (frame / 2) % 2 === 0 ? 260 : 5;
    if (i === 5) delayMs = 500;
    if (i === 8) delayMs = delays[(frame / 2) % delays.length];
    if (i === 9) delayMs = 900; // every packet arrives outside freshness window
    queue.push({
      deliverAt: sentAt + delayMs,
      id,
      packet: { seq: Math.floor(frame / 2) + 1, mx: 0.7, mz: 0, q: 0, e: 0, jump: 0, serverTime: sentAt }
    });
  }
}

queue.sort((a, b) => a.deliverAt - b.deliverAt || a.packet.seq - b.packet.seq);
let cursor = 0;
let steps = 0;
for (let frame = 0; frame <= 660; frame++) {
  const now = frame * (1000 / 60);
  while (cursor < queue.length && queue[cursor].deliverAt <= now) {
    const item = queue[cursor++];
    const ok = room.submitInput(item.id, item.packet, now);
    if (ok) accepted.set(item.id, accepted.get(item.id) + 1);
    else rejected.set(item.id, rejected.get(item.id) + 1);
  }
  steps += room.advance(now).steps;
}

assert.ok(steps >= 650, 'server fixed-step simulation keeps advancing during client-side packet chaos');
assert.ok(accepted.get('p0') > 250, 'healthy low-latency client inputs are accepted');
assert.ok(accepted.get('p1') > 250, 'jittered client still submits useful fresh inputs');
assert.ok(accepted.get('p3') > 150, 'packet loss does not permanently block later sequence numbers');
assert.ok(rejected.get('p4') > 0, 'out-of-order packets are rejected after newer packets arrive');
assert.equal(accepted.get('p9'), 0, 'packets delayed beyond 750ms are never treated as fresh');
assert.ok(rejected.get('p9') > 0, 'persistently stale link is explicitly rejected');
assert.ok(lastInputs.get('p0').maxMx > 0, 'healthy player keeps moving while another client has a bad link');
assert.ok(lastInputs.get('p3').maxMx > 0, 'player with packet loss still receives subsequent controls');
assert.equal(lastInputs.get('p6').mx, 0, 'disconnected player input becomes neutral after timeout');
assert.ok(lastInputs.get('p9').mx === 0, 'stale-link player cannot inject delayed movement');
assert.ok(lastInputs.get('p0').ticks >= 650, 'healthy player remains part of every server tick');
assert.ok(lastInputs.get('p0').ticks === lastInputs.get('p9').ticks,
  'one stale client does not reduce simulation ticks for healthy clients');

room.stop();
console.log('PASS: deterministic 10-player network chaos (jitter, packet loss, reordering, 900ms stale queue, disconnect) without slowing healthy players');
