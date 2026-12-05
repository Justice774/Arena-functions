# Authoritative WebSocket v2 — transport foundation

## Endpoint

`/ws/v2` is an isolated protocol alongside the legacy `/ws` relay. Both endpoints share the HTTP server, Origin allowlist, connection cap, payload cap, heartbeat, and per-socket message token bucket.

## Client messages

- `{"type":"create","name":"Player","kind":"root2","mode":"frags","difficulty":1}`
- `{"type":"join","roomCode":"abcde","name":"Player","kind":"sin"}`
- `{"type":"start"}` — owner only.
- `{"type":"input","seq":1,"mx":0,"mz":0,"aimX":1,"aimZ":1,"attack":false,"skillQ":false,"skillE":false,"jump":false}`
- `{"type":"leave"}`

Player IDs are assigned by the server socket; clients cannot choose identity, position, health, or room ownership. Inputs are validated by the simulation core. Room codes are five hexadecimal characters.

## Server messages

- `ready` advertises protocol version, 60 Hz simulation and 20 Hz snapshot cadence.
- `joined` returns the assigned player ID, room code and initial authoritative snapshot.
- `snapshot` contains server-owned fighter state, active walls and simulation events.
- `room_closed`, `left`, and structured `error` responses report lifecycle.

## Server loop

The server advances the room manager at 60 Hz using a bounded fixed-step runner. It broadcasts one snapshot per room every 50 ms (20 Hz). Stale inputs are neutralized by the simulation core. The legacy `/ws` route remains unchanged.

## Important limitations — not production-ready gameplay yet

- The existing browser client still connects to `/ws`; it has not been migrated to `/ws/v2`.
- The simulation currently handles movement and emits attack/Q/E intent events, but it does not yet execute the seven classes' combat algorithms, cooldowns, bots, respawn, scoring or match timer.
- Input is latest-state based; a very short press/release between input packets can still be lost. Before gameplay migration, add reliable edge counters/commands with replay protection.
- No real two-device, mobile, packet-loss or regional latency test has been performed.
- Do not deploy or direct players to this endpoint until combat parity and browser migration are complete.
