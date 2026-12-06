'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { ArenaRoom } = require('../server/arena-room');
const { tickActiveRooms } = require('../server/room-scheduler');

const ROOM_COUNT = 10;
const PLAYERS_PER_ROOM = 10;
const FRAMES = 300;
const rooms = [];

for (let r = 0; r < ROOM_COUNT; r++) {
  const room = new ArenaRoom({ id: 'arena-multi-' + r });
  for (let p = 0; p < PLAYERS_PER_ROOM; p++) {
    assert.equal(room.addPlayer('r' + r + '-p' + p, {
      nick: 'P' + p,
      kind: ['root2', 'sin', 'sq', 'inv', 'exp', 'abs', 'tan'][p % 7]
    }), true, 'each room accepts its ten independent participants');
  }
  assert.ok(room.startMatch('r' + r + '-p0', {
    mode: 'time', timeLimit: 60, bots: [], random: () => 0.5
  }));
  room.advance(0);
  rooms.push(room);
}

const started = performance.now();
let totalSteps = 0;
let snapshots = 0;
let maxSnapshotBytes = 0;
let maxRoomAdvanceMs = 0;
let totalDroppedMs = 0;
const frameDurations = [];
const scheduledRooms = new Map(rooms.map(room => [room.id, { authoritative: true, game: room }]));

for (let frame = 1; frame <= FRAMES; frame++) {
  const frameStarted = performance.now();
  const now = frame * (1000 / 60);
  for (let r = 0; r < ROOM_COUNT; r++) {
    const room = rooms[r];
    for (let p = 0; p < PLAYERS_PER_ROOM; p++) {
      const id = 'r' + r + '-p' + p;
      assert.equal(room.submitInput(id, {
        seq: frame,
        serverTime: now,
        mx: p % 2 ? -0.65 : 0.65,
        mz: 0.2,
        aiming: true,
        fire: frame % 30 === 0,
        aim: { x: 8 - p, y: 0, z: 12 },
        q: 0, e: 0, jump: 0
      }, now), true, 'normal 60Hz input is accepted independently in every room');
    }
  }
  const frameMetrics = tickActiveRooms(scheduledRooms, now, (_room, snapshot) => {
    snapshots++;
    const bytes = Buffer.byteLength(JSON.stringify(snapshot));
    maxSnapshotBytes = Math.max(maxSnapshotBytes, bytes);
    assert.ok(bytes < 16 * 1024, 'each ten-player room snapshot stays below the 16 KiB budget');
  });
  totalSteps += frameMetrics.totalSteps;
  totalDroppedMs += frameMetrics.totalDroppedMs;
  maxRoomAdvanceMs = Math.max(maxRoomAdvanceMs, frameMetrics.maxRoomAdvanceMs);
  frameDurations.push(performance.now() - frameStarted);
}

const elapsedMs = performance.now() - started;
frameDurations.sort((a, b) => a - b);
const p95FrameMs = frameDurations[Math.floor((frameDurations.length - 1) * 0.95)] || 0;
const maxFrameMs = frameDurations[frameDurations.length - 1] || 0;
for (let r = 0; r < ROOM_COUNT; r++) {
  const room = rooms[r];
  assert.ok(room.match.tick >= FRAMES - 2,
    'room ' + r + ' completes its own fixed-step simulation');
  assert.equal(room.runtime.players.size, PLAYERS_PER_ROOM);
  assert.equal(room.match.fighters.length, PLAYERS_PER_ROOM);
}
assert.equal(totalSteps, ROOM_COUNT * FRAMES,
  'one room never consumes or steals another room\'s simulation steps');
assert.ok(snapshots >= ROOM_COUNT * 90,
  'all rooms independently produce their 20Hz snapshot stream');
assert.ok(maxSnapshotBytes < 16 * 1024);

console.log('MULTIROOM LOAD: rooms=' + ROOM_COUNT +
  ', humanPlayers=' + (ROOM_COUNT * PLAYERS_PER_ROOM) +
  ', simulatedTicks=' + totalSteps +
  ', snapshots=' + snapshots +
  ', maxSnapshotBytes=' + maxSnapshotBytes +
  ', elapsedMs=' + elapsedMs.toFixed(2) +
  ', avgFrameMs=' + (elapsedMs / FRAMES).toFixed(3) +
  ', p95FrameMs=' + p95FrameMs.toFixed(3) +
  ', maxFrameMs=' + maxFrameMs.toFixed(3) +
  ', maxRoomAdvanceMs=' + maxRoomAdvanceMs.toFixed(3) +
  ', droppedSimulationMs=' + totalDroppedMs.toFixed(3) +
  ', aggregateTicksPerSecond=' + (totalSteps * 1000 / elapsedMs).toFixed(0));

for (const room of rooms) room.stop();
console.log('PASS: ten isolated 10-player authoritative rooms advance independently under concurrent 60Hz input');
