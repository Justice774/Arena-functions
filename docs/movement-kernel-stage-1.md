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

This is a movement extraction, not the completed server-authoritative game. Ability cooldowns, combat, hit resolution, walls/obstacle world representation, bots, respawn, and authoritative input handling remain to be extracted. The legacy `src/simulation.js` is still a prototype and must not replace the live game loop.

## Verification

Unit tests cover movement parity cases and static integration tests verify that the browser uses the shared kernel. CI must run before this draft is considered ready.
