# Authoritative 1/x pull attack

Ports the original `1/x` basic attack into the server simulation:

- Ray starts 0.6 units ahead of the fighter and advances in 0.3-unit steps.
- Maximum ray length 11 units; collision width 1.05 units.
- Solid arena geometry and hostile walls stop the ray before target checks.
- First valid target is hit; raw damage is `clamp(70 / distance, 7, 28)` and the shared class multiplier is applied by `applyDamage`.
- On a successful non-lethal hit, pull the target up to 2.2 units toward the attacker, stopping if the destination is blocked.
- The central damage function still enforces shield, guard, absorb, damage scaling and wall occlusion.
