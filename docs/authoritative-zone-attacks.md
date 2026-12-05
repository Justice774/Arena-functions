# Authoritative x² zones and tg x pillars

Adds server-owned delayed area effects:

## x² basic attack

- Aim is clamped to 12 units and the arena boundary.
- A three-step series cycles through square zones with radii 0.9 / 1.4 / 2.3 and raw damage 16 / 24 / 44.
- Zones trigger after 0.55 seconds; series resets after 2.5 seconds without another attack.
- Square inclusion uses the original rotated-axis test and `r + 0.4` margin.

## tg x

- Basic attack creates four circular pillars along facing at 2.7-unit spacing, each with radius 1.3, raw damage 21 and staggered delay starting at 0.39 seconds.
- `tg x Q` creates three lanes at angle offsets -0.4 / 0 / +0.4 radians, four pillars per lane. A shared once-set ensures each fighter is damaged at most once across the 12 zones.
- `tg x E` echo creates a second delayed basic pillar wave.

All zones use the central damage resolver, so the 1/x wall blocks hostile damage even when an area overlaps the target. Zone geometry, timing and once-sets are replicated in snapshots.
