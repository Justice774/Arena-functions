# Authoritative √2 triangle attack

Ports the `√2` basic attack as a moving triangular hit volume:

- Advances 17 units/second from an initial 0.8-unit offset, up to 11 units.
- Uses the original triangle projection tests along and perpendicular to the facing direction.
- Basic triangle: length 2.2, half-width expanding behind the moving tip; tip hits use `28 * √2` raw damage and the rest use 28.
- `√2 E` stores two powered charges. Each powered triangle is twice as long and multiplies damage by 1.25; a charge is consumed when the attack is launched.
- Hits each fighter at most once and stops at solid arena geometry or hostile walls.
- All damage is resolved by the central server damage function.
