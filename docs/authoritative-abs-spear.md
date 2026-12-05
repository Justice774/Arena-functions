# Authoritative |x| spear attack

Ports the `|x|` basic attack as two server-owned spear projectiles:

- Launches two rays at `face ± 0.09` radians.
- Speed 24 units/second, max travel 14 units, collision width 0.95.
- Each spear pierces distinct fighters and applies 13 raw damage per hit.
- Each spear can bounce twice from solid arena geometry or hostile walls; reflection uses the original X/Z side test, resets its local ray distance and hit set, but preserves total travel distance.
- Every hit goes through the central damage resolver.
