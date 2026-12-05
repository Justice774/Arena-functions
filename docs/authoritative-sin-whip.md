# Authoritative sin whip attack

Ports the original `sin` basic attack as an instant curved ray:

- Maximum range 9 units; collision width 1.2.
- Curvature is `sin(distance * 1.8) * 0.9 * min(1, distance / 2)` along the ray's perpendicular axis.
- The ray stops at solid arena geometry or hostile walls, but pierces and can hit multiple distinct fighters along the path.
- Damage uses the original elapsed-time wave: `v = abs(sin(2 * matchElapsed))`; a crest (`v > 0.9`) deals 24 raw damage, otherwise `8 + 5v`.
- Every hit goes through the shared server damage resolver.
