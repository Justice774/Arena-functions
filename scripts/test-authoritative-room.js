'use strict';

const assert = require('node:assert/strict');
const { AuthoritativeRoom, sanitizeInput } = require('../server/authoritative-room');

const ticks = [];
const room = new AuthoritativeRoom({
  roomId: 'arena-test1',
  tickRate: 60,
  snapshotRate: 20,
  inputTimeoutMs: 100,
  initialState: { x: 0 },
  simulateTick(state, inputs, dt, tick) {
    const input = inputs.get('p1');
    state.x += input.mx * dt;
    ticks.push({ tick, input });
  }
});

assert.equal(room.addPlayer('p1', { nickname: 'One' }), true);
assert.equal(room.addPlayer('p1'), false, 'duplicate player ids are rejected');
assert.equal(room.addPlayer('p2'), true);
assert.equal(room.addPlayer('p3'), true);
assert.equal(room.addPlayer('p4'), true);
assert.equal(room.addPlayer('p5'), true);
assert.equal(room.addPlayer('p6'), true);
assert.equal(room.addPlayer('p7'), true);
assert.equal(room.addPlayer('p8'), true);
assert.equal(room.addPlayer('p9'), true);
assert.equal(room.addPlayer('p10'), true);
assert.equal(room.addPlayer('p11'), false, 'room capacity is capped at ten');

assert.equal(room.submitInput('p1', { seq: 1, mx: 1, mz: 0, q: 1, aim: { x: 3, y: 0, z: 4 } }, 0), true);
assert.equal(room.submitInput('p1', { seq: 1, mx: -1 }, 1), false, 'duplicate input sequence is rejected');
assert.equal(room.submitInput('missing', { seq: 2, mx: 1 }, 1), false, 'unknown players cannot submit input');
assert.equal(room.submitInput('p1', { seq: 2, mx: NaN }, 1), false, 'non-finite input is rejected');
assert.deepEqual(sanitizeInput({ mx: 9, mz: -9, aim: { x: 100, y: -100, z: 1 } }), {
  mx: 1, mz: -1, aiming: false, fire: false,
  aim: { x: 64, y: -8, z: 1 }, q: 0, e: 0, jump: 0
}, 'valid but excessive axes and aim are clamped');

assert.equal(room.advance(0).steps, 0, 'first clock sample initializes the fixed-step clock');
const first = room.advance(50);
assert.equal(first.steps, 3, '50ms at 60Hz advances three deterministic simulation ticks');
assert.equal(first.snapshot.tick, 3, 'snapshot carries the latest server tick');
assert.equal(first.snapshot.players.find(p => p.id === 'p1').lastInputSeq, 1,
  'snapshot acknowledges the latest accepted input sequence');
assert.equal(ticks[0].input.q, true, 'Q counter produces a one-tick edge');
assert.equal(ticks[1].input.q, false, 'Q edge is not repeated while held');
assert.ok(room.state.x > 0, 'server simulation callback owns and changes authoritative state');

const stale = room.advance(250);
assert.equal(stale.steps, 5, 'catch-up work is bounded after a long scheduling pause');
assert.ok(stale.droppedMs > 0, 'excess backlog is dropped rather than causing an unbounded spiral');
assert.equal(ticks.at(-1).input.mx, 0, 'stale client input becomes neutral');
assert.equal(ticks.at(-1).input.fire, false, 'stale input cannot leave firing stuck on');

const rateLimited = new AuthoritativeRoom({
  roomId: 'arena-rate',
  inputRatePerSecond: 90,
  inputBurst: 120,
  initialState: {},
  simulateTick() {}
});
assert.equal(rateLimited.addPlayer('p'), true);
for (let seq = 1; seq <= 120; seq++) {
  assert.equal(rateLimited.submitInput('p', { seq, mx: 0.5 }, 0), true,
    'the configured input burst is accepted');
}
for (let seq = 121; seq <= 150; seq++) {
  assert.equal(rateLimited.submitInput('p', { seq, mx: 0.5 }, 0), false,
    'packets beyond the burst budget are dropped');
}
assert.equal(rateLimited.players.get('p').lastSeq, 120,
  'rate-limited packets do not advance the acknowledged sequence');
for (let seq = 151; seq <= 160; seq++) {
  const accepted = rateLimited.submitInput('p', { seq, mx: 0.5 }, 100);
  assert.equal(accepted, seq <= 159,
    'the token bucket replenishes at the configured per-second rate');
}
assert.equal(rateLimited.players.get('p').lastSeq, 159,
  'only packets with available rate-limit tokens are acknowledged');
for (let seq = 160; seq <= 189; seq++) {
  assert.equal(rateLimited.submitInput('p', { seq, mx: 0.5 }, 1100), true,
    'the input budget recovers after the burst ends');
}
assert.equal(rateLimited.players.get('p').lastSeq, 189);
rateLimited.stop();

const freshnessInputs = [];
const freshness = new AuthoritativeRoom({
  roomId: 'arena-freshness',
  initialState: {},
  simulateTick(state, inputs) { freshnessInputs.push(inputs.get('p').q); }
});
assert.equal(freshness.addPlayer('p'), true);
assert.equal(freshness.submitInput('p', { seq: 1, mx: 1, serverTime: 0 }, 751), false,
  'a control packet queued for more than 750ms is rejected');
assert.equal(freshness.players.get('p').lastSeq, -1,
  'a stale packet cannot advance the acknowledged sequence');
assert.equal(freshness.submitInput('p', { seq: 1, mx: 1, serverTime: 1051 }, 1000), false,
  'a client cannot claim a snapshot timestamp from the future');
assert.equal(freshness.submitInput('p', { seq: 1, mx: 1, serverTime: 250 }, 1000), true,
  'a packet at the 750ms freshness boundary is accepted');
assert.equal(freshness.submitInput('p', { seq: 2, q: 1, serverTime: 250 }, 1001), false,
  'an expired ability edge is rejected instead of firing after a network stall');
assert.equal(freshness.players.get('p').lastSeq, 1);
assert.equal(freshness.submitInput('p', { seq: 2, mx: 0.5, q: 1, serverTime: 900 }, 1001), true,
  'input resumes after the client receives a fresh server snapshot');
freshness.advance(1001);
assert.equal(freshness.advance(1018).steps, 1);
assert.equal(freshnessInputs.at(-1), false,
  'a Q press from a stale packet is discarded and cannot replay on reconnect');
assert.equal(freshness.submitInput('p', { seq: 3, q: 2, serverTime: 1018 }, 1018), true,
  'a new ability press after reconnect is still accepted');
freshness.advance(1035);
assert.equal(freshnessInputs.at(-1), true,
  'a new post-reconnect Q press fires normally');
freshness.stop();

const staleEdgeResults = [];
const staleEdges = new AuthoritativeRoom({
  roomId: 'arena-stale',
  inputTimeoutMs: 100,
  initialState: {},
  simulateTick(state, inputs) { staleEdgeResults.push(inputs.get('p').q); }
});
assert.equal(staleEdges.addPlayer('p'), true);
assert.equal(staleEdges.submitInput('p', { seq: 1, q: 1 }, 0), true);
staleEdges.advance(0);
const expiredEdge = staleEdges.advance(200);
assert.equal(expiredEdge.steps, 5);
assert.equal(staleEdges.submitInput('p', { seq: 2, q: 1 }, 201), true);
const resumed = staleEdges.advance(218);
assert.equal(resumed.steps, 1);
assert.equal(staleEdgeResults.at(-1), false,
  'an ability press from an expired packet must not fire after the player resumes');
staleEdges.stop();

assert.equal(room.removePlayer('p1'), true);
assert.equal(room.removePlayer('p1'), false);
room.stop();
assert.equal(room.advance(1000).steps, 0, 'stopped rooms never continue simulating');
assert.equal(room.addPlayer('late'), false, 'stopped rooms reject new players');

console.log('PASS: authoritative room fixed-step simulation, bounded catch-up, input validation, per-player packet rate limiting, stale-input neutralization, and 10-player capacity');
