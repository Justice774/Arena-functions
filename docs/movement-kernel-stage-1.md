# Shared movement kernel — stage 1

Extracted the original ground-movement and skill-leap equations from `public/index.html:updateFighter` into `public/arena-movement.js`.

## Preserved behavior

- Diagonal input normalization.
- Axis-separated X then Z collision resolution.
- Escape behavior when a fighter is already trapped inside a newly-created obstacle.
- Arena clamp at `ARENA - 0.6`.
- Ground lookup using the original player radius and current height.
- Jump impulse 9.5, gravity 24, and the original `ground + 0.05` jump condition.
- Parabolic skill leap: linear interpolation plus `20 * k * (1-k)` vertical arc.
- Existing dash speed/input override remains in `updateFighter`; the shared kernel receives its resolved movement vector and speed.

## Architecture

The browser loads `public/arena-movement.js`; Node imports the exact same file through `src/movement.js`. The module has no Three.js, DOM, renderer, or network dependencies. Collision and terrain functions are supplied by adapters.

## Not included yet

This is the first extraction layer, not the completed server-authoritative game. `src/simulation.js` now uses the same movement and world modules, initializes fighters at the actual platform height, detects jump presses as edges, owns dynamic wall lifetime, and applies server-side damage occlusion. Server wall height is relative to the owner's current platform, matching the browser's `owner.y + 2.6` behavior. The live WebSocket room flow still relays host snapshots and does not yet instantiate `MatchRoom`; combat formulas for all seven classes, ability cooldowns, bots, respawn and match lifecycle remain to be moved.

## Verification

Unit and static integration tests cover movement parity, collision order, terrain, wall bounds/ownership/expiry, server damage occlusion, and browser module wiring. GitHub Actions has run the suite; the latest commit is awaiting its final result.
