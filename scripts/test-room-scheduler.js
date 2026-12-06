'use strict';

const assert = require('node:assert/strict');
const { tickActiveRooms } = require('../server/room-scheduler');

function makeRoom(id, steps, finished = false) {
  const snapshots = [];
  return {
    id,
    authoritative: true,
    game: {
      match: { finished },
      runtime: {},
      advance(now) {
        this.lastNow = now;
        return { steps, snapshot: { roomId: id, tick: now } };
      }
    },
    snapshots
  };
}

const a = makeRoom('a', 1);
const b = makeRoom('b', 2);
const finished = makeRoom('finished', 0, true);
const legacy = { authoritative: false, game: null };
const rooms = new Map([['a', a], ['b', b], ['finished', finished], ['legacy', legacy]]);
const sent = [];
const metrics = tickActiveRooms(rooms, 1234.5, (room, snapshot) => sent.push([room.id, snapshot]));

assert.deepEqual(metrics, { activeRooms: 2, advancedRooms: 2, totalSteps: 3, snapshots: 2 });
assert.deepEqual(sent.map(entry => entry[0]), ['a', 'b']);
assert.equal(a.game.runtime.lastNow, 1234.5);
assert.equal(b.game.runtime.lastNow, 1234.5);
assert.equal(finished.game.runtime.lastNow, undefined, 'finished matches are not advanced');
console.log('PASS: shared monotonic scheduler advances active rooms once per frame, skips finished/legacy rooms, and broadcasts snapshots independently');
