# Authoritative eˣ infection chain

Ports the `eˣ Q` infection projectile and delayed damage chain:

- Projectile speed 18 units/second, max range 11 and width 1.1.
- Hostile walls and solid arena geometry stop it.
- A hit applies infection with a 0.3-second initial delay.
- Three pulses use raw damage 4, 8 and 16, spaced 0.7 seconds apart; the shared class damage multiplier and central damage protections apply.
- On the second pulse, a non-child infection spreads once to living nearby fighters within 4 units that are not already infected. Child infections start after 0.5 seconds and do not spread again.
- Infection ownership is server-side; delayed pulses continue to use the original attacker identity and central damage gate.
