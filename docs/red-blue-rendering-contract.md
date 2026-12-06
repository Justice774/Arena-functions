# Red eˣ and Blue sin visual integration contract

This is the client-rendering contract for the authoritative combat state added in
`gameplay/red-growth-blue-precision`. It deliberately does not change the legacy
`/ws` host-relay client: the new effects must be rendered only after the browser
has joined the authoritative protocol and is consuming its snapshots.

## Snapshot state

The renderer should treat the latest authoritative snapshot as the source of truth.
Do not simulate damage, collision, cooldowns, or effect lifetime in the browser.

### eˣ — Growth

- `projectiles[]`: render `type: "sprout"` as a small red seed/spark at
  `(x, y, z)`, oriented by `angle`. Use `totalDistance` only for optional
  trail intensity; do not calculate hit damage client-side.
- `fields[]`: render a ground decal centred at `(x, y + 0.03, z)` with
  `radius`. The first 0.8 seconds are the warning phase (thin pulsing outline,
  no filled damage area); after that, transition to a filled growing field.
  `t` and `duration` determine the warning/expiry fade. Remove a visual as
  soon as its id is absent from the newest snapshot.
- Fighter `surge` and `overheat`: show a bright forward-flow aura while
  `surge > 0`; show a dim red/orange heat shimmer while `overheat > 0`.
  These values are authoritative remaining seconds, not client timers.

### y = sin(x) — Precision

- `whips[]`: render a telegraph during `t < duration`. Reconstruct the curve
  from origin `(x, y, z)` and `angle` using the same path equation as the
  server: for distance (d) from 0.6 to 8, offset =
  `sin(d * 1.8) * 0.9 * min(1, d / 2)`. Use a narrow cyan line; brighten it
  for `crest: true`. The server resolves the hit at the end of the windup.
- `rings[]`: these are directional expanding arc bands, not full circles.
  Use `angle` as the forward direction, `arc` as the half-angle, and current
  radius `t * 11`. The three waves have staggered start times; preserve their
  individual ids so each band fades independently.

## Event-driven feedback

Use snapshot `events[]` only for short-lived feedback (hit flash, damage number,
field pulse, whip impact). Persistent geometry must come from the state arrays
above. Because snapshots repeat recent events, the client must deduplicate event
feedback; never replay an event merely because it appears in another snapshot.
Prefer a stable event identity if the protocol later adds one; until then, dedupe
by a bounded composite key of `tick`, `type`, and the event's relevant entity ids.

## Rendering and networking rules

1. Interpolate fighter positions between the two newest snapshots; render combat
   effects from the newest snapshot and avoid client-side collision prediction.
2. Keep effect meshes in id-keyed maps. Update existing meshes, create newly seen
   ids, and dispose meshes whose ids disappear. This prevents mesh leaks during
   long matches.
3. Render effects locally on every client from the same authoritative snapshot.
   Never send effect positions or hit results from one browser to another.
4. Keep visual animation frame-rate independent. Snapshot timing is 20 Hz while
   the simulation advances at 60 Hz; use the snapshot's `t` values and smooth
   transitions, not assumptions that one render frame equals one simulation tick.
5. On room close, match end, or return to menu, dispose every effect mesh and
   clear all id maps.

## Acceptance checks

- Two clients observing the same snapshot show the same field, whip, and wave
  positions and lifetimes.
- A field visibly warns for 0.8 s, expands to its final radius, pulses only while
  active, and disappears at expiry or owner removal.
- A whip telegraph lasts 0.3 s; moving the target before impact can avoid damage.
- Sin Q shows three separate directional bands, not three full rings.
- Repeated snapshots do not duplicate damage numbers or impact flashes.
- Repeatedly creating and removing effects does not increase live mesh count.
