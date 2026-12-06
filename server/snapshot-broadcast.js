'use strict';

// Snapshots are replaceable full states. Never queue stale world states behind a
// slow socket: skip this frame and let the next fresh snapshot resynchronize it.
const MAX_SNAPSHOT_BUFFERED_BYTES = 256 * 1024;

function broadcastSnapshot(room, snapshot) {
  const allEvents = snapshot && snapshot.state && Array.isArray(snapshot.state.events)
    ? snapshot.state.events : [];
  // Most players acknowledge events at similar rates. Build one serialized
  // payload per distinct acknowledgement instead of filtering/stringifying for
  // every socket on every 20 Hz snapshot.
  const messagesByAck = new Map();
  const firstEventSeq = allEvents.length ? allEvents[0].seq : Infinity;

  for (const client of room.clients) {
    if (client.readyState !== 1) continue;
    if (client.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES) continue;

    const ack = Number.isSafeInteger(client.lastEventAck) ? client.lastEventAck : 0;
    // Any acknowledgement before the retained event window needs the exact
    // same unfiltered event payload. With no events, every client is equivalent.
    const cacheKey = ack < firstEventSeq ? -1 : ack;
    let message = messagesByAck.get(cacheKey);
    if (message === undefined) {
      if (cacheKey === -1) {
        // With no events to remove (or no event acknowledged yet), every client
        // can share the original snapshot serialization.
        message = JSON.stringify({ type: 'server_state', snapshot });
      } else {
        const pendingEvents = allEvents.filter(event => event.seq > ack);
        const clientSnapshot = {
          ...snapshot,
          state: { ...snapshot.state, events: pendingEvents }
        };
        message = JSON.stringify({ type: 'server_state', snapshot: clientSnapshot });
      }
      messagesByAck.set(cacheKey, message);
    }
    client.send(message);
  }
}

module.exports = { broadcastSnapshot, MAX_SNAPSHOT_BUFFERED_BYTES };
