# Reliable action commands — stage 1

The authoritative input protocol now separates continuous movement state from discrete actions.

## Continuous state

`mx`, `mz`, `aimX`, `aimZ`, and held button values describe the latest known player state.

## Discrete actions

An input packet may include up to eight ordered action commands:

`actions: [{"seq": 1, "type": "skillQ"}, {"seq": 2, "type": "jump"}]`

Supported action types are `attack`, `skillQ`, `skillE`, and `jump`. The client must retain unacknowledged commands and resend them in later input packets until `actionAck` in a server snapshot reaches their sequence number.

The server deduplicates action sequence numbers, queues at most 32 pending actions per fighter, processes at most eight per simulation tick, and clears pending commands after 500 ms without fresh input so tab suspension/disconnect cannot fire stale actions on resume.

`inputAck` acknowledges the latest continuous input packet; `actionAck` separately acknowledges the latest accepted discrete action. They must not be conflated.

## Important integration requirement

The browser has not yet been migrated to send `actions` or consume `actionAck`. This is a protocol/simulation foundation and does not by itself guarantee delivery from the current browser UI. The next client adapter must capture key/button edges immediately, retain commands until acknowledged, and avoid replaying an action after reconnect unless the server confirms the same match/session.
