# Authoritative room manager — stage 1

Adds `AuthoritativeRoomManager`, a server-side owner of room membership and simulation lifecycle.

## Responsibilities

- Create unique rooms with a designated owner.
- Admit up to 10 human players per room; bot capacity remains separate in `MatchRoom`.
- Restrict bot creation and match start to the room owner.
- Prevent a player identity from occupying multiple rooms simultaneously.
- Route sequenced input to `MatchRoom.submitInput` rather than accepting client positions or health.
- Advance every room through one bounded fixed-step runner.
- Publish server snapshots and clean up player/room membership on leave.

## Scope

This manager is not yet attached to the live `/ws` relay. The existing browser still uses host/client presence messages. A later transport integration must authenticate socket-to-player identity, call this manager for join/start/input/leave, and broadcast snapshots at a bounded rate. Do not deploy or switch clients until that adapter is implemented and tested end-to-end.
