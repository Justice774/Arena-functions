# Shared class combat rules — stage 1

Extracted the original seven-class balance values into `public/arena-combat.js`, shared by browser and Node.js.

## Single-source values

For each class the shared table now owns HP, damage multiplier, preferred bot range, maximum attack range, attack cooldown, attack delay, Q/E cooldowns, and projectile speed where present.

The browser `KINDS` table reads these values from `ArenaCombat.CLASS_RULES`; it no longer duplicates those balance numbers. Server fighters also use the same class HP values.

## Server damage order

`MatchRoom.applyDamage` now uses the same order as the original `hurt()` function:

1. Resolve the attacker's class damage multiplier.
2. Apply target guard reduction (0.35).
3. Apply bot difficulty reduction (0.55 / 0.75 / 1.0).
4. If absorb is active, heal by half the raw incoming amount before class multipliers, matching the original game.
5. Apply damage, kill state, and the original +30 HP kill reward.

Wall occlusion is checked before any of these effects.

## Scope

This is balance-data and generic damage resolution extraction only. The seven classes' attack construction, projectile paths, delayed zones, chain effects, ability state transitions, and cooldown ticking are not yet server-authoritative. The live WebSocket room flow still does not instantiate `MatchRoom`.
