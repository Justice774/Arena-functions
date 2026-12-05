# Wall occlusion geometry — stage 2

This stage hardens the pure geometry primitive used to decide whether a hostile effect's path intersects a finite 1/x barrier.

## Included

- Segment-vs-finite-wall intersection in the XZ plane with vertical bounds.
- Normalizes non-unit wall normals.
- Handles endpoint contact, a segment beginning on the wall plane, and a segment travelling along the wall plane.
- Supports multiple barriers and ignores a barrier owned by the attacker.
- Rejects malformed geometry without throwing.
- Adds focused regression tests for the edge cases above.

## Important limitation

This stage does **not** yet wire the helper into the live browser combat loop or the authoritative server. The current game still applies damage directly from several different effect paths (`hurt`, `splash`, `moveRay`, `moveTriangle`, `zone`, `cage`, wave/ring and dash handlers). A later integration stage must route every hostile damage attempt through one common occlusion gate and prove coverage for all seven classes. Do not treat this PR alone as delivering the full 1/x gameplay rule.

## Verification

The 15 geometry test cases were run with Node.js 22 in an isolated local test harness and passed. The repository CI result must still be checked on the PR after GitHub Actions runs.
