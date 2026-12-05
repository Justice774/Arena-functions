# Shared simulation extraction — stage 1

This branch is the first correction pass after the independent gameplay audit. It does not replace the live game or alter the deployed service.

## Decisions fixed for the migration

- A room targets 10 human players. Bot capacity is a separate limit; an 18-fighter match is not automatically balanced or supported.
- The room creator is a lobby administrator, never the simulation authority.
- The server is authoritative for movement, collisions, abilities, damage, cooldowns, bots, scoring, and match lifecycle.
- The browser and server will import the same pure gameplay modules.
- The 1/x barrier blocks every hostile damaging attack/effect: direct projectiles and beams, delayed zones/pillars, waves, cages, and persistent area effects. This must be implemented in damage/occlusion resolution, not only projectile collision.
- Preserve the existing seven-class rules. Extract them; do not re-invent them.
- Use fixed 60 Hz simulation and initially publish snapshots at 20 Hz.
- Keep transport behind an adapter. WebSocket is the first transport, but simulation must not depend on Render, a region, or a provider.
- Bound outbound queues and drop superseded snapshots for slow clients.
- Do not claim global availability from a single region. Add regions only after real route, RTT, packet-loss, and bandwidth measurements.

## Audit findings that constrain implementation

The current server.js is still a host-authoritative relay and caps rooms at 8 connections. The browser hurt() function mixes combat rules with DOM, Three.js, and network logging. Abilities also create render objects directly; for example, sine rings and the 1/x wall are stored in Three.js/effect structures. The new src/simulation.js is not a drop-in replacement: it has simplified movement and does not implement arena geometry, class stats, combat, bot AI, or reconnect lifecycle.

The current network snapshot is JSON and includes whole-room fighter state plus an event replay log. The audit estimates current traffic at 2.8–4 GB per hour for a full eight-player room. These figures are estimates from the audit, not measurements on every hosting plan or network. A compact binary snapshot is a later optimization; first define and measure a bounded versioned protocol.

## Migration order

1. Capture existing gameplay as deterministic reference tests and resolve disputed rules, including the 1/x barrier and maximum fighter count.
2. Extract pure arena geometry and movement rules; keep rendering outside.
3. Make the browser run the extracted modules in offline mode and prove parity.
4. Add an early thin server/client vertical slice with one class and movement.
5. Move all seven classes, damage, effects, and bot decisions to the server.
6. Add rooms, reconnect tokens, version negotiation, queue backpressure, metrics, and bounded snapshot encoding.
7. Test from real networks in Russia and other CIS countries without VPN, then add other world regions based on measurements.

## Release gates

- Reference tests pass for all seven classes and collision edge cases.
- A wall blocks all hostile damaging effects, not merely moving projectiles.
- Short press/release edges cannot be lost; acknowledgements refer to inputs actually processed by the simulation.
- Snapshot bandwidth and slow-client behavior are measured under load.
- At least three full rooms are soak-tested on the chosen production instance.
- No deployment or migration of the live Render service occurs as part of this branch.
