# Server-authoritative migration status

## Live WebSocket modes

New browser-created rooms request the server-authoritative mode:

- The room creator is only the room owner; they do not simulate the match.
- Every participant sends sequenced movement/aim/attack/ability input to the server.
- `server.js` runs the authoritative room runtime and broadcasts snapshots at 20 Hz while the simulation advances at 60 Hz.
- The browser interpolates server snapshots and replays bounded combat events for visual effects. Local visual effects cannot apply local damage in this mode. Remote interpolation now adapts its buffer from observed snapshot-arrival jitter (100–220 ms), retains up to 12 samples, and extrapolates for at most 75 ms across short gaps before holding the latest authoritative position. The buffer decays back toward 100 ms after stable delivery. A reconnect discards the pre-disconnect snapshot and interpolation history so stale positions cannot be rendered as fresh state.
- If the creator disconnects, ownership transfers and the server simulation continues.
- The old host-relay protocol remains as a compatibility fallback for clients that do not request authoritative mode. It is not used by the updated browser adapter.

The server-authoritative WebSocket path has passed a localhost integration test with 10 concurrent clients: room creation/join, all-player input acknowledgements, server-delivered combat events, per-client event acknowledgements, rejection of forged client snapshots, owner disconnect, continued simulation, capacity rejection, and rematch. A deterministic 300-tick simulation/load check also passed with 2, 5, and 10 human inputs; each scenario simulates 10 total fighters by filling the remaining roster slots with server-driven bots. In the latest CI run, all 300 ticks completed for each scenario while every human input stream submitted 60 packets/second without rate limiting. Average tick cost was approximately 0.227 ms / 0.164 ms / 0.050 ms for 2 / 5 / 10 human inputs, with serialized snapshots of 14,237 / 14,052 / 11,867 bytes respectively. These are in-process CI measurements, not concurrent-WebSocket or Render/network benchmarks. A real two-device / two-network playtest and deployed 2/5/10-player load tests are still outstanding.

## New server runtime foundation

\`server/authoritative-room.js\` introduces a renderer-independent fixed-step room runtime:

- 60 Hz simulation ticks by default, configurable from 10–120 Hz.
- The performance overlay also reports the current WebSocket `bufferedAmount` and how many input sends were skipped by the 2 KiB backpressure guard. Skipped input is not queued for later replay; the next fresh input supersedes it, avoiding a burst of stale controls after congestion.
- The browser sends an application-level latency probe every 2 seconds after `welcome`; the server immediately echoes its sequence ID. The client calculates RTT and smoothed RTT jitter from `performance.now()`, discards unmatched/late replies, and clears outstanding probes on disconnect/leave. The optional `?perf=1` overlay displays RTT, RTT jitter, and snapshot interpolation delay separately. RTT is a per-client transport round trip, not a guarantee of input-to-visible-action latency.
- `scripts/test-remote-interpolation.js` checks shortest-path angle interpolation, jitter-driven buffer growth and recovery, bounded extrapolation, single/empty sample behavior, and early/late render times. `scripts/test-client-reconnect.js` also verifies that a disconnect clears the last snapshot before recovery.

- 20 Hz snapshots by default, independently paced from simulation.
- Up to 10 players per room.
- Monotonic per-player input sequence numbers; duplicate and out-of-order packets are rejected.
- Per-player token-bucket input limit: 90 packets/second with a burst allowance of 120. The normal browser sender is approximately 30 packets/second; excess packets are dropped without advancing the acknowledged sequence.
- Replaceable world and presence snapshots are skipped for clients whose WebSocket send buffer exceeds 256 KiB; the next current snapshot replaces stale queued state instead of extending a backlog.
- Combat events are retained in a bounded 512-event window and acknowledged independently per client. Invalid input cannot advance an event acknowledgement.
- Movement and aim values are bounded; non-finite numeric input is rejected.
- Q/E/jump are converted from monotonic counters into one-tick edge events.
- Input older than 250 ms becomes neutral, preventing stuck movement or firing after a tab stall.
- For manual client diagnostics, append `?perf=1` to the game URL: the overlay reports FPS/frame/update/draw/render timings and the current interpolation delay plus observed snapshot jitter. This measures snapshot-arrival stability, not end-to-end RTT.\n\nThe browser echoes the server timestamp from its latest received snapshot; queued input packets more than 750 ms behind server time (or implausibly in the future) are rejected before sequence acknowledgement or token consumption. Q/E/jump counters from rejected stale packets are consumed without firing, so delayed ability presses cannot replay after reconnect. Legacy packets without this optional timestamp remain accepted.
- `scripts/test-arena-network-chaos.js` runs a deterministic 10-player simulation with packet loss, jitter from 0–900 ms, out-of-order delivery, a persistently stale client, and a mid-match disconnect. It asserts the fixed-step server keeps advancing, healthy clients continue receiving ticks, disconnected input becomes neutral, and packets outside the freshness window are rejected.
- Catch-up work is bounded (5 ticks by default); excess backlog is dropped rather than causing a spiral of death.
- Only a server-owned \`simulateTick\` callback can mutate the authoritative state. The runtime has no API for clients to submit positions, health, kills, cooldowns, or snapshots.

This is the fixed-step simulation foundation used by the new server-authoritative room mode. It is not, by itself, proof that the complete game is release-ready.

## Progress in this branch

- `server/authoritative-room.js`: tested fixed-step room scheduler, bounded input validation, per-player token-bucket packet limits (90/s, burst 120), sequence checks, 10-player cap, stale-input neutralization, and independently paced snapshots.
- `server/arena-simulation.js`: first server-side fighter movement slice. It runs movement, normalized directional input, facing, ground jump/gravity, sampled leap travel, dash travel, and existing speed modifiers using the shared geometry module. It has no Three.js or DOM dependency.
- `server/arena-lifecycle.js`: server-owned fighter state, health regeneration, damage modifiers, death, spawn selection, and respawn. Damage rejects self-hits, friendly fire, invalid/overflowing damage, and uses the existing bot difficulty damage multipliers by default.
- `server/arena-match.js`: composes lifecycle and movement into a renderer-independent match tick, obtains bot input only through a server callback, and serializes a restricted snapshot without exposing mutable class descriptors.
- `server/arena-combat.js`: server-side basic attacks and Q/E ability handlers now exist for all seven classes. This includes projectile/field/wave/whip/triangle/zone effects, teleport, temporary inverse wall placement, absolute dash/absorb, and tangent pillar zones. These are first parity slices with deterministic tests; visual effects are intentionally omitted and exact balance/edge-case parity still needs independent review.
- `server/arena-bots.js`: server-owned target selection, difficulty-based aiming, ability decisions, and grid navigation/pathfinding. `server/arena-match.js` now uses this bot brain by default; clients do not need to run bot AI.
- `server/arena-match.js`: server-side frag/time match-end evaluation, including co-op team totals and draw handling.
- `server/arena-room.js`: a tested room lifecycle wrapper that caps rooms at 10 total fighters, creates server-owned rosters, assigns teams, spawns every fighter at a valid location, starts the fixed-step runtime, validates participant inputs, transfers room ownership when the creator disconnects, supports rematches after a finished match, and shuts down empty rooms.
- `server.js` + `public/index.html`: the browser requests `authoritative:true` by default. All participants submit input packets; the server owns match simulation and broadcasts serialized snapshots. Snapshot and presence broadcasts are bounded for slow clients. Combat events are filtered by per-client acknowledgement. Remote fighters are interpolated from a short snapshot buffer; local movement prediction remains client-side while health, combat, and outcomes remain server-owned. The old host-relay path remains only as a compatibility fallback.
- `scripts/test-server-websocket.js`: starts a real local HTTP/WebSocket server and verifies ten-client authoritative room setup, concurrent input acknowledgements, server-delivered combat events, valid/invalid event acknowledgements, rejection of forged state, creator disconnect, continued server ticks, capacity rejection, and owner-started rematch. The dedicated Tests workflow installs `ws` and runs this integration test.
- `server/arena-lifecycle.js`: edge-case hardening now preserves self-hit/friendly-fire rejection reasons during spawn protection, prevents missing projectile-owner stats from poisoning HP, clamps invalid/negative regen, and ignores corrupt fighter coordinates during spawn scoring.
- `server/arena-kinds.js`: server class descriptors are protected from prototype-key lookups; automated parity tests compare their combat-relevant values with the browser class table.
- `public/arena-geometry.js` and `public/arena-world.js`: shared collision and static map definitions.
- Automated tests now cover movement, lifecycle edge cases, seven-class descriptor parity, combat, bot decisions, room lifecycle, rematches, and server match outcomes. An end-to-end WebSocket test starts a real server plus ten clients and verifies concurrent input-driven server state, combat-event delivery and acknowledgement, rejection of forged client snapshots, continued simulation after the original owner disconnects, ownership transfer, capacity enforcement, and rematch. GitHub Actions runs `npm test` on pushes to `main` and pull requests. The server-authoritative WebSocket path is wired in code but has not yet passed a real two-device / two-network playtest or the 2/5/10-player load gates. Do not call it release-ready until those checks pass.

## Migration order

1. **Shared world and geometry complete:** deterministic arena geometry/collision helpers live in `public/arena-geometry.js`, and the 16 static cover blocks are defined in `public/arena-world.js`. Both browser and Node can load them.
2. **Movement and lifecycle slices implemented:** `server/arena-simulation.js` owns tested movement; `server/arena-lifecycle.js` owns tested health, damage, timers, death and respawn; `server/arena-match.js` composes those into server match ticks. Next, wire `ArenaRoom` into the live WebSocket adapter, expose server snapshots to every client, and remove the host relay only after two-client network tests pass. Then independently verify all seven classes against browser rules, especially wall reflections and chained effects. Preserve existing balance and wall/cover rules.
3. Port bot decision-making and navigation to the server; clients must never decide bot actions.
4. Replace host/client room roles with room owner metadata only. Every participant, including the creator, submits input to the server. No participant sends authoritative state.
5. Broadcast server snapshots; clients interpolate remote entities and use bounded local prediction/reconciliation for their own fighter.
6. Remove \`hostSend\`, \`readHost\`, \`replay\`, \`remoteInput\`, and the legacy host relay after parity tests pass.

## Release gates

- Closing the creator's tab does not stop or reset a match.
- Two clients in different networks can move, attack, use Q/E, die, respawn, and finish a match with server-verified outcomes.
- A stalled/disconnected client cannot freeze the simulation or leave inputs stuck.
- Deterministic tests cover geometry, all seven classes, damage, cooldowns, bots, and match endings.
- CI simulation checks cover 2, 5, and 10 human input streams with a ten-fighter total roster, including server-driven bots; tick duration and snapshot size are measured. Repeat these with 2, 5, and 10 real concurrent WebSocket clients under network load on the deployed service.
- Only after real-device and deployed load gates pass should the legacy host-authoritative protocol be removed.


## Восстановление соединения

В authoritative-комнатах неожиданный WebSocket disconnect больше не удаляет игрока немедленно. Сервер сохраняет его fighter и input sequence на 20 секунд (настраивается через `ARENA_RECONNECT_GRACE_MS`, допустимый диапазон 100–60000 мс), выдаёт одноразовый 256-битный resume token и после истечения окна удаляет резерв игрока. Клиент хранит токен в localStorage отдельно для каждого room code; при повторном входе в ту же комнату токен возвращает прежний server player ID, а сервер ротирует токен. Явный выход через кнопку «Выйти из команды» отзывает токен и удаляет игрока сразу.

Если отключается владелец, право запуска передаётся подключённому участнику, но отключённый игрок остаётся зарезервированным и при возврате не отбирает владение обратно. Resume welcome сообщает последний подтверждённый input sequence и счётчики Q/E/jump, чтобы перезагрузка страницы не привела к вечному отклонению новых пакетов. Токен одноразовый: после успешного возврата сервер удаляет старый и выдаёт новый; повторное использование старого токена отклоняется. Проверка срока действия закрывает и точную границу `expiresAt`. WebSocket-интеграционный тест дополнительно проверяет повторный возврат с ротированным токеном и восстановление исходного владельца, когда все участники комнаты одновременно были отключены.

Клиентская страница автоматически переподключает WebSocket после неожиданного обрыва; каждый сокет должен не только открыться, но и получить `welcome` в течение 4 секунд, иначе попытка закрывается и запускается следующая. Это покрывает ситуацию, когда TCP/WebSocket установился, но сервер перестал отвечать на прикладные сообщения. Повторные попытки выполняются с экспоненциальной задержкой (400 мс → 800 мс → 1,6 с → до 4 с), используя сохранённый resume token; попытки прекращаются примерно через 18 секунд, чтобы оставить запас до серверного 20-секундного окна. Пока сокет отключён, клиент не предсказывает движение и не ставит старые input-пакеты в очередь. После welcome он принимает серверные input sequence и счётчики способностей, сбрасывает pending jump и ждёт свежий snapshot. Явный выход отменяет дальнейшие попытки. Автоматический reconnect покрыт отдельным тестом адаптера с имитацией WebSocket, включая неудачную первую попытку и повторный успех.\n\nОграничение: токен обеспечивает возврат после повторного подключения/перезагрузки в пределах grace window; это не переносит комнату между перезапусками процесса сервера и не гарантирует восстановление после истечения срока.

## Multi-room capacity check

`npm test` also runs `scripts/test-arena-multiroom-load.js`: ten independent authoritative rooms, ten human fighters per room, 60 Hz input per player, and 20 Hz snapshots. It verifies that all 100 simulated participants complete their own room ticks, that one room does not consume another room's simulation steps, and that each ten-player snapshot remains under the current 16 KiB budget. This is a deterministic in-process capacity regression test, not a claim about a particular hosting plan or public-internet latency.

## Slow-client snapshot recovery

Snapshot broadcasting is isolated in `server/snapshot-broadcast.js`. A socket whose outbound buffer exceeds 256 KiB skips replaceable snapshots instead of accumulating obsolete world states. When its queue drains, the next full snapshot restores the current world; per-client combat-event acknowledgements are still applied. `scripts/test-snapshot-broadcast.js` verifies that a slow consumer is skipped, healthy peers continue receiving updates, and the recovered socket receives the newest tick and state rather than a stale backlog. This tests the application-level backpressure policy with deterministic fake sockets; real network congestion still requires an end-to-end deployment test.

## Shared room simulation cadence

The process uses one 8 ms scheduler rather than one timer per match. Each frame captures one monotonic timestamp and advances every active authoritative room once, then broadcasts each room's snapshot independently. Finished matches and legacy relay rooms are skipped. This reduces timer count and per-room cadence drift; it does not parallelize CPU work or guarantee that a computationally expensive room cannot consume event-loop time. Worker-thread isolation remains a separate scaling step if measured tick cost requires it.


## Real WebSocket multi-room load regression

`scripts/test-arena-websocket-load.js` starts the actual Node HTTP/WebSocket server and opens 100 client sockets across 10 independent authoritative rooms (10 players per room). Each room starts a match; every client then sends sequenced movement input at approximately 60 packets/second while receiving the server's 20 Hz full-state snapshots. The test records per-client snapshot counts and gaps, input acknowledgement progress, aggregate bytes delivered, and client-side outbound input buffering. It fails if any client stops receiving regular snapshots or its input stream stops being acknowledged.

This is an actual localhost WebSocket integration/load regression, unlike the in-process simulation benchmark. It still does not model geographic RTT, packet loss on public networks, Render CPU/network limits, or multiple server processes. In particular, the client-side `bufferedAmount` metric is the client's outbound input queue; server-side slow-consumer handling remains covered separately by `scripts/test-snapshot-broadcast.js` with deterministic socket doubles. A deployed multi-region or two-network playtest remains a release gate.


## Snapshot serialization reuse

`server/snapshot-broadcast.js` groups connected clients by their last acknowledged combat-event sequence. For each distinct acknowledgement value it filters the event list and serializes the corresponding full snapshot once, then reuses that immutable JSON payload for every client in the group. This avoids repeating the same filter/copy/JSON work for players whose event acknowledgements match, while preserving independent event delivery for clients at different acknowledgement positions. The broadcaster still skips sockets above the 256 KiB outbound-buffer threshold. `scripts/test-snapshot-broadcast.js` verifies shared payload reuse for both zero and nonzero acknowledgements and confirms filtering does not mutate the authoritative snapshot.


## Bounded client combat-event replay

The browser now processes at most 24 pending server combat events per render frame through `public/arena-network.js`. Combat events are presentation replays; canonical health, damage, movement, and match outcomes remain server-owned. A client that receives a large retained event window after a stall spreads visual replay work over multiple frames rather than executing the entire backlog in one frame. Events are not discarded by this batching helper: the client's acknowledged sequence advances only as each event is actually replayed. The helper is covered by `scripts/test-arena-network.js`, including a 1,000-event backlog and invalid sequence entries.

The broadcaster also canonicalizes acknowledgement groups before the oldest retained event: clients with different ack numbers that still need the entire retained event window share the same serialized payload. Event-free snapshots are shared regardless of acknowledgement value. This avoids redundant JSON work when clients have not yet acknowledged any event in the current retention window.

## Server bot navigation and target-scan cost

Bot navigation uses a static 48×48 arena grid. The grid's ground and wall obstruction heights are now precomputed once when a match creates its bot context, rather than rescanning every arena wall for every cell visited by every path search. Dynamic A* search still runs when a bot needs a route and reuses typed-array work buffers.

Bot target selection is refreshed on a 120 ms tactical cadence instead of rescanning every enemy every 60 Hz simulation tick. The selected target's line of sight is still refreshed every simulation tick, so firing decisions react to current cover; a dead or missing target triggers immediate retargeting, and a target change invalidates the old route. Bots with no available enemy cache that absence for the same short interval. These changes reduce repeated AI work without moving bot decisions to clients or changing the server-authoritative combat rules. Regression coverage is in `scripts/test-arena-bots.js`.

## Server runtime performance telemetry

Set `ARENA_PERF_LOG=1` to emit one `ARENA_SIM_PERF` JSON record every ten seconds while authoritative matches are active. In addition to simulation frame duration, per-room advance time, dropped simulation time, and peak active rooms, the record includes maximum scheduler frame gap, maximum snapshot broadcast duration, accumulated snapshot serialization and socket-send time, number of delivered/skipped snapshots, serialization count, and serialized payload bytes. Snapshot timing and byte-count work is opt-in; the normal path does not calculate payload byte lengths or collect timing samples. Use the measurements under representative concurrent rooms before deciding whether to introduce Worker Threads or a separate simulation process. A quiet local benchmark is not a substitute for production measurements on the chosen hosting plan.

## Render deployment and instance lifecycle

The Render Blueprint uses `/healthz` as its health-check path. This endpoint returns a minimal no-cache JSON readiness response without reading static assets or touching match state. On `SIGTERM` or `SIGINT`, the server stops its simulation timer, stops accepting new WebSocket upgrades, and closes existing WebSocket clients with close code `1012` (service restart), allowing the browser's exponential reconnect logic to run. The integration test verifies both the health endpoint and the restart close code.

Match rooms and reconnect reservations are currently held in process memory. A Render instance replacement or restart therefore ends active matches; the reconnect token cannot restore a room after a completely new process starts. This is acceptable for the first controlled two-player test, but durable match recovery and multi-instance scaling require shared room/session storage and a deliberate room-routing design. Do not scale this in-memory server horizontally as-is.
