# Authoritative match lifecycle — stage 1

Extracts the original match-level rules into the server simulation:

- Frags mode ends when a fighter reaches 7 kills.
- Time mode lasts 300 seconds; winner is ranked by kills, then fewer deaths. Exact ties produce a draw.
- A killed fighter waits 3 seconds, then respawns at a deterministic safe spawn point chosen to maximize distance from living fighters.
- Respawn restores maximum HP, resets combat statuses/cooldowns and grants 1.5 seconds of spawn protection.
- Damage starts a 5-second combat-calm window; after it expires, HP regenerates at 2 HP/second.
- Server snapshots include match status, remaining time, winner ID, shield time and respawn countdown.

## Scope

This stage covers the individual free-for-all match lifecycle. Cooperative team scoring, full class abilities, projectiles, damage zones, bot AI and the browser's new snapshot renderer remain unfinished. The browser still uses the legacy host-relay protocol; `/ws/v2` is not yet a playable client migration.
