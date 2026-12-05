# Server-authoritative multiplayer migration

## Goal

Replace the current host-simulated relay with a server-owned match simulation. The target room size is **5–10 human players**. A browser may create a room, but it must not own physics, bots, combat outcomes, health, score, or match completion.

## Target runtime

- One Node process owns room membership and each room's match state.
- A fixed 60 Hz simulation step advances authoritative state. State snapshots are published at a lower configurable rate (initial target: 20 Hz).
- Clients send compact, sequenced controls only. Positions, health, kills, cooldowns, damage, and hit claims from clients are never accepted.
- Clients render timestamped snapshots using interpolation; optional local movement prediction is reconciled against server acknowledgements.
- Each room is isolated. A slow or disconnected client must not pause other players or rooms.
- Server-side limits cover 10 humans per room, bounded bot counts, payload size, input rate, room count, and connection count.

## Capacity and performance assumptions

The initial target is 10 humans per room, with bots separately capped. The process must use one shared fixed-step runner rather than one unbounded timer per player. Simulation catch-up is capped to avoid a spiral of death after event-loop stalls. Load tests should cover multiple concurrent full rooms, not just ten sockets in one room. Room count and snapshot frequency must be selected from measured CPU, memory, and outbound bandwidth on the actual Render instance.

## Migration phases

1. **Simulation kernel (this PR's first increment):** add a deterministic fixed-step runner, authoritative room/fighter state, bounded input validation, sequence rejection, stale-input neutralization, and tests for 10-player room capacity. This is a foundation, not yet a playable server-authoritative game.
2. **Extract gameplay rules:** move movement/collision, arena geometry, cooldowns, damage, all seven fighter abilities, respawn, scoring, match clock, and bot navigation/AI from the browser into server modules. Add deterministic tests for each ability and collision edge case.
3. **Protocol v2:** replace the legacy host-snapshot and replay-log protocol with explicit join, input, snapshot, event, leave, and reconnect messages. Validate room membership and ownership on every message. Add per-connection input rate limits and bounded outbound queues.
4. **Client renderer:** remove client-side combat authority. Keep Three.js rendering, controls, HUD, audio/visual effects, interpolation buffer, and bounded prediction/reconciliation. No client-side damage or hit resolution.
5. **Operations and verification:** add load tests for 10 players per room and multiple rooms, soak tests, reconnect tests, server tick-lag metrics, snapshot bandwidth metrics, and deployment runbook. Do not deploy until the staged client and server protocol are compatible.

## Correctness rules

- Simulation time advances only in fixed steps; wall-clock time is used only for transport timeouts and metrics.
- Inputs are sequenced and latest-state coalesced. Duplicate/out-of-order inputs are discarded.
- A client that stops sending valid input is neutralized after a short timeout.
- Only server code mutates authoritative fighter state or emits damage/kill/match events.
- Every snapshot carries a monotonically increasing tick/version and server timestamp.
- Reconnects rejoin by authenticated room/player identity; they do not regain authority by claiming a role.
- A host disconnect must not destroy the room or stop the match.

## Current limitations of this increment

The existing browser game still runs its legacy host-authoritative protocol. The new simulation kernel is not wired into the live WebSocket server or browser yet; its movement model intentionally does not claim to implement the existing arena collisions, abilities, bots, or combat. The PR must remain draft until phases 2–5 are complete and integration/load tests pass.
