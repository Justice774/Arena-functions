# Server-owned cooldowns — stage 1

The authoritative simulation now owns attack, Q, and E cooldown timers for every human fighter.

- Attack cooldown comes from the shared class profile's `attackCooldown`.
- Q cooldown comes from `qCooldown`.
- E cooldown comes from `eCooldown`.
- Timers decay only with fixed simulation time, not client-reported time.
- A discrete action received while its cooldown is active is consumed/acknowledged but not emitted as an accepted action.
- Snapshots expose remaining cooldowns alongside input/action acknowledgements.

This prevents a modified client from bypassing the class cooldown values at the input protocol layer. It does not yet execute the seven classes' attack or ability effects; it only authorizes action timing. Movement, cooldown state and reliable action sequencing are server-owned, while damage, projectiles, status effects, bots and match rules remain unfinished.
