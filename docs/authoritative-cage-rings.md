# Authoritative root2 cage and sin rings

## √2 Q — Pythagorean cage

- Aim center is clamped to 10 units and arena bounds.
- Radius is 2.55 units, matching the original 3-unit cage with its 0.85 damage/hold radius.
- During the 0.3–1.1 second active window, unshielded fighters inside the cage receive a short held state refreshed each tick; held movement is reduced to 15%.
- At 1.1 seconds, living fighters in range take 40 raw damage through the central damage resolver.

## sin Q — expanding rings

- Creates three rings at delays of 0, 0.35 and 0.70 seconds.
- Each ring expands at 11 units/second to radius 10.
- A fighter is hit once per ring when the radial front passes within 0.7 units and the vertical difference is within 0.8.
- Each hit deals 14 raw damage through the central damage resolver.

Both effects are server-owned, replicated in snapshots and subject to hostile-wall damage occlusion.
