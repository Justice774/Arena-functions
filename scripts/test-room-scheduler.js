'use strict';

const assert = require('node:assert/strict');
const { tickActiveRooms } = require('../server/room-scheduler');

function makeRoom(id, steps, finished = false, finishOnAdvance = false) {
  const snapshots = [];
  return {
    id,
    authoritative: true,
    game: {
      match: { finished },
      runtime: {},
      advance(now) {
        this.lastNow = now;
        if (finishOnAdvance) this.match.finished = true;
        return { steps, snapshot: this.match.finished ? null : { roomId: id, tick: now } };
      },
      snapshot(now) {
        return { roomId: id, tick: now, finished: this.match.finished };
      }
    },
    snapshots
  };
}

const a = makeRoom('a', 1);
const b = makeRoom('b', 2);
const finished = makeRoom('finished', 0, true);
const finishing = makeRoom('finishing', 1, false, true);
const legacy = { authoritative: false, game: null };
const rooms = new Map([['a', a], ['b', b], ['finished', finished], ['finishing', finishing], ['legacy', legacy]]);
const sent = [];
const metrics = tickActiveRooms(rooms, 1234.5, (room, snapshot) => sent.push([room.id, snapshot]));

assert.deepEqual(metrics, { activeRooms: 3, advancedRooms: 3, totalSteps: 4, snapshots: 3, totalDroppedMs: 0, maxRoomAdvanceMs: metrics.maxRoomAdvanceMs });
assert.deepEqual(sent.map(entry => entry[0]), ['a', 'b', 'finishing']);
assert.equal(sent[2][1].finished, true,
  'a match that finishes between snapshot boundaries emits a terminal snapshot');
assert.equal(a.game.lastNow, 1234.5);
assert.equal(b.game.lastNow, 1234.5);
assert.equal(finished.game.lastNow, undefined, 'finished matches are not advanced');
assert.equal(finishing.game.lastNow, 1234.5);
const afterFinish = tickActiveRooms(rooms, 1242.5, (room, snapshot) => sent.push([room.id, snapshot]));
assert.deepEqual(afterFinish, { activeRooms: 2, advancedRooms: 2, totalSteps: 3, snapshots: 2, totalDroppedMs: 0, maxRoomAdvanceMs: afterFinish.maxRoomAdvanceMs },
  'finished room is skipped after its terminal snapshot has been sent');
console.log('PASS: shared scheduler emits terminal snapshots on off-boundary match completion and skips finished/legacy rooms');
