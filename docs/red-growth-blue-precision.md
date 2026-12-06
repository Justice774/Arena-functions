# eˣ growth and sin precision combat

This document describes the authoritative simulation implementation on
`gameplay/red-growth-blue-precision`.

## eˣ — Growth

- Basic attack launches a narrow, accelerating projectile.
- Launch speed: 5 units/s; acceleration: 18 units/s²; speed cap: 14 units/s.
- Projectile width: 1.0; maximum travel: 10 units.
- Raw hit damage grows with travelled distance: `min(26, 5 + 2.15 * distance)`.
- Basic attack cooldown: 0.9 s.
- Q places a stationary field at the aimed point, clamped to arena bounds and at most
  10 units from the fighter. It warns for 0.8 s, remains active for 3 s, grows from
  radius 0.9 to 3.0, stops at solid barriers when aimed, and deals 7 raw damage every 0.5 s to fighters inside.
- E grants 1.6 s of 1.5x movement speed, then a 1.4 s overheat at 0.6x movement
  speed. Basic attacks are locked for the full 3 s.

The previous heat combo and spreading infection are removed from this class's new
server simulation.

## y = sin(x) — Precision

- Basic attack records a curved sinusoidal path and resolves it 0.3 s later against
  targets' positions at impact time. The lane is narrow (0.55), reaches 8 units,
  and hits only the first target. The critical crest state is captured at windup.
- Basic attack cooldown: 0.7 s.
- Q emits three expanding directional arc bands, spaced 0.3 s apart. Each band is
  centred on the fighter's aim direction with a 0.38 radian half-angle. A fighter
  can be hit once by each band; existing damage and wall gates still apply.
- E remains unchanged.

## Integration status

The authoritative simulation publishes `fields`, `whips`, ring `angle/arc`, and
fighter `surge/overheat` in snapshots. The legacy browser client currently uses the
older `/ws` host-relay path and does not consume these new authoritative fields.
This PR therefore validates server mechanics but is not yet a playable browser-client
integration. Rendering and migration to the authoritative WebSocket path must be
completed before friend playtesting.
