'use strict';

const MAX_SERVER_EVENTS_PER_FRAME = 24;

// Combat events are visual replays, not authoritative state. Process a bounded
// batch per render frame so a client returning from a long stall cannot spend
// one frame replaying hundreds of attacks/effects.
function selectPendingEvents(events, lastSeq, limit = MAX_SERVER_EVENTS_PER_FRAME) {
  if (!Array.isArray(events)) return [];
  const after = Number.isSafeInteger(lastSeq) ? lastSeq : 0;
  const max = Number.isSafeInteger(limit) ? Math.max(0, Math.min(256, limit)) : MAX_SERVER_EVENTS_PER_FRAME;
  if (max === 0) return [];
  const pending = [];
  for (const event of events) {
    if (!event || !Number.isSafeInteger(event.seq) || event.seq <= after) continue;
    pending.push(event);
    if (pending.length >= max) break;
  }
  return pending;
}

const api = Object.freeze({ MAX_SERVER_EVENTS_PER_FRAME, selectPendingEvents });
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.ArenaNetwork = api;
