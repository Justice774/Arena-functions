# Authoritative eˣ heat projectile

Ports the `eˣ` basic attack into the server simulation:

- Projectile speed 28 units/second, maximum travel 9 units, collision width 1.05.
- Projectile origin and aim direction are captured when the attack is accepted; later player movement does not move the projectile origin.
- Solid arena geometry and hostile walls stop the projectile.
- On the first valid hit, raw damage is `2 * exp(0.28 * combo)`; the shared class multiplier and central damage protections are applied server-side.
- Consecutive hits on the same target within the 0.65-second lock window increase the combo. Switching targets resets it unless the `keep` state is active; combo is capped at 8.
- Projectiles are advanced on fixed simulation ticks, included in snapshots and removed when blocked, expired, or hit.
