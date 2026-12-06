'use strict';

// Snapshots are replaceable full states. Never queue stale world states behind a
// slow socket: skip this frame and let the next fresh snapshot resynchronize it.
const MAX_SNAPSHOT_BUFFERED_BYTES = 256 * 1024;

function broadcastSnapshot(room, snapshot) {
  let sharedMessage = null;
  const allEvents = snapshot && snapshot.state && Array.isArray(snapshot.state.events)
    ? snapshot.state.events : [];
  for (const client of room.clients) {
    if (client.readyState !== 1) continue;
    if (client.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES) continue;
    const ack = Number.isSafeInteger(client.lastEventAck) ? client.lastEventAck : 0;
    const pendingEvents = allEvents.filter(event => event.seq > ack);
    let message;
    if (pendingEvents.length === allEvents.length) {
      if (sharedMessage === null) sharedMessage = JSON.stringify({ type: 'server_state', snapshot });
      message = sharedMessage;
    } else {
      const clientSnapshot = { ...snapshot, state: { ...snapshot.state, events: pendingEvents } };
      message = JSON.stringify({ type: 'server_state', snapshot: clientSnapshot });
    }
    client.send(message);
  }
}

module.exports = { broadcastSnapshot, MAX_SNAPSHOT_BUFFERED_BYTES };
