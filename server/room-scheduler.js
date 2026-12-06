'use strict';

// One process-wide cadence visits every active room. This avoids creating one
// interval per match and gives all rooms the same monotonic frame timestamp.
function tickActiveRooms(rooms, nowMs, onSnapshot) {
  let activeRooms = 0;
  let advancedRooms = 0;
  let totalSteps = 0;
  let snapshots = 0;
  for (const room of rooms.values()) {
    if (!room.authoritative || !room.game || !room.game.runtime ||
        room.game.match && room.game.match.finished) continue;
    activeRooms++;
    const result = room.game.advance(nowMs);
    advancedRooms++;
    totalSteps += result.steps;
    if (result.snapshot) {
      snapshots++;
      if (typeof onSnapshot === 'function') onSnapshot(room, result.snapshot);
    }
  }
  return { activeRooms, advancedRooms, totalSteps, snapshots };
}

module.exports = { tickActiveRooms };
