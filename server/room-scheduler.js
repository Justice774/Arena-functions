'use strict';

const { performance } = require('node:perf_hooks');

// One process-wide cadence visits every active room. This avoids creating one
// interval per match and gives all rooms the same monotonic frame timestamp.
function tickActiveRooms(rooms, nowMs, onSnapshot) {
  let activeRooms = 0;
  let advancedRooms = 0;
  let totalSteps = 0;
  let snapshots = 0;
  let totalDroppedMs = 0;
  let maxRoomAdvanceMs = 0;
  for (const room of rooms.values()) {
    if (!room.authoritative || !room.game || !room.game.runtime ||
        room.game.match && room.game.match.finished) continue;
    activeRooms++;
    const roomStarted = performance.now();
    const result = room.game.advance(nowMs);
    const roomDuration = performance.now() - roomStarted;
    maxRoomAdvanceMs = Math.max(maxRoomAdvanceMs, roomDuration);
    totalDroppedMs += Number.isFinite(result.droppedMs) ? result.droppedMs : 0;
    advancedRooms++;
    totalSteps += result.steps;
    // A match can finish on a simulation tick between 20 Hz snapshot
    // boundaries. Publish one terminal snapshot before skipping it next frame.
    const snapshot = result.snapshot ||
      (room.game.match && room.game.match.finished ? room.game.snapshot(nowMs) : null);
    if (snapshot) {
      snapshots++;
      if (typeof onSnapshot === 'function') onSnapshot(room, snapshot);
    }
  }
  return { activeRooms, advancedRooms, totalSteps, snapshots, totalDroppedMs, maxRoomAdvanceMs };
}

module.exports = { tickActiveRooms };
