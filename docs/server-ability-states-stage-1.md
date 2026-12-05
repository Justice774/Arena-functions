# Server ability states — stage 1

Adds server-owned state transitions for abilities whose effects can be represented without browser rendering:

- `√2 E`: two powered-triangle charges (`squared`).
- `sin E`: 1.3-second damage shield and 1.3-second movement boost.
- `x² E`: 2.5-second guard; movement is slowed and incoming damage is reduced by the shared damage rule.
- `eˣ E`: 4-second heat-combo preservation state (`keep`).
- `tg x E`: 4-second echo state (`echo`).
- `|x| Q`: 1.5-second absorb state; incoming damage heals half the raw amount.
- `1/x Q`: teleport up to 11 units toward the server-validated aim point, stopping at a reachable unblocked surface.
- `1/x E`: create a 4-second server-owned wall 2.4 units ahead, 6 units wide and 2.6 units tall from the owner's platform height. The central damage gate blocks hostile damage through it while allowing the owner to attack through it.

All statuses decay on fixed simulation ticks and are included in snapshots. The 1/x wall is authoritative and is also used by server collision/damage queries.

## Still unfinished

These are state transitions, not complete class combat. The √2 triangle attack, sin rings/whip, x² leap/zones, 1/x pull/beam, eˣ projectiles/infection, |x| projectiles/dash and tg x pillars remain to be ported. Bots and team/co-op rules are also not implemented. Browser `/ws/v2` migration remains pending.
