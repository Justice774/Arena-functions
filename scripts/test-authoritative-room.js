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

console.log('PASS: authoritative room fixed-step simulation, bounded catch-up, input validation, stale-input neutralization, and 10-player capacity');
