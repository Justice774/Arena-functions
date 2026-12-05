# Central 1/x damage gate — stage 3

This stage connects the shared barrier geometry to the existing browser combat loop without changing the seven classes' attack formulas.

## Implementation

- The same pure geometry module is now loaded by the browser and imported by Node tests/server code.
- The existing `hurt()` function is the single point where damage is applied (`t.hp -= amount`).
- `hurt()` now checks the segment from attacker to target against every active hostile wall before applying damage.
- The attacker's own wall is ignored, preserving the existing rule that the 1/x owner can attack through their own wall.
- The gate fails closed if a wall exists but the geometry module did not load.
- The check is independent of visual effect type, so projectile, beam, splash, delayed zone/pillar, cage, wave, dash and chain-reaction damage all pass through it.

## Verification scope

Geometry regression tests cover 15 segment/barrier cases. Static integration tests verify that the browser loads the shared module before combat code, the central damage gate is present, and there is only one direct HP damage write.

## Known limitation

This is still the existing host-authoritative game. It does not move damage simulation to the server, nor does it provide authoritative server-side wall enforcement yet. The gate uses the attacker's current position when damage resolves; a later simulation extraction should preserve an explicit attack origin for effects whose source point must remain fixed after casting.

No deployment or merge is part of this stage.
