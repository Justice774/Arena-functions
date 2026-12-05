# Server leap and dash — stage 1

Adds two movement abilities to the authoritative simulation using the same pure movement equations as the browser:

- `x² Q`: compute a reachable point up to 13 units toward aim, then follow the shared 0.8-second parabolic leap curve. On landing, apply a radius-4 splash with a maximum raw damage of 25 and quadratic falloff.
- `|x| E`: perform the original two-angle dash arc (`face + 0.7`, then `face - 0.7`) over 0.34 seconds at speed 26. Each opponent can be hit once for 16 raw damage; central server damage resolution applies class multiplier, shield/guard/absorb and wall occlusion.

Both movement paths are server-owned and replicated through snapshots. Dash hit IDs are stored server-side and never accepted from clients.

## Still unfinished

Other attacks and abilities remain to be ported: √2 triangle, sin whip/rings, x² square zones, 1/x pull, eˣ projectile/infection, |x| spear, and tg x pillars. Bot AI, co-op teams and the browser `/ws/v2` renderer remain unfinished.
