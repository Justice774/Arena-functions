'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { ArenaRoom } = require('../server/arena-room');

for (const playerCount of [2, 5, 10]) {
  const room = new ArenaRoom({ id: 'arena-load' + playerCount });
  for (let i = 0; i < playerCount; i++) {
    assert.equal(room.addPlayer('p' + i, {
      nick: 'P' + i,
      kind: ['root2','sin','sq','inv','exp','abs','tan'][i % 7]
    }), true);
  }
  const bots = Array.from({ length: 10 - playerCount }, (_, i) => ({
    kind: ['root2','sin','sq','inv','exp','abs','tan'][i % 7],
    name: 'Bot ' + i
  }));
  assert.ok(room.startMatch('p0', { mode: 'time', timeLimit: 60, bots, random: () => 0.5 }));
  assert.equal(room.match.fighters.length, 10,
    'each load scenario simulates ten total human and bot fighters');
  room.advance(0);

  const started = performance.now();
  let totalSteps = 0;
  for (let frame = 1; frame <= 300; frame++) {
    const now = frame * (1000 / 60);
    for (let i = 0; i < playerCount; i++) {
      assert.equal(room.submitInput('p' + i, {
        seq: frame, mx: i % 2 ? -0.7 : 0.7, mz: 0.2,
        aiming: true, fire: frame % 20 === 0,
        aim: { x: 8 - i, y: 0, z: 12 }, q: 0, e: 0, jump: 0
      }, now), true, '60Hz input stream remains below the per-player packet limit');
    }
    totalSteps += room.advance(now).steps;
  }
  const elapsedMs = performance.now() - started;
  const snapshot = room.snapshot(5000);
  const bytes = Buffer.byteLength(JSON.stringify(snapshot));
  assert.ok(room.match.tick >= 295,
    playerCount + ' players should complete approximately 300 fixed simulation ticks');
  assert.equal(snapshot.players.length, playerCount);
  assert.ok(bytes < 16 * 1024,
    playerCount + ' player snapshot should remain below the 16 KiB message budget');
  console.log('LOAD ' + playerCount + ' players: ticks=' + room.match.tick +
    ', advanceSteps=' + totalSteps + ', avgTickMs=' + (elapsedMs / Math.max(1, room.match.tick)).toFixed(3) +
    ', snapshotBytes=' + bytes);
  room.stop();
}

console.log('PASS: deterministic 2/5/10-player server simulation and snapshot-size checks');
