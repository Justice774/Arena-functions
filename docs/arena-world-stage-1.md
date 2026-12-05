# Shared arena world geometry — stage 1

Extracted the original arena terrain and collision queries into `public/arena-world.js`, shared by the browser and Node.js.

## Preserved behavior

- Reconstructs all 16 static arena blocks from the original map definitions.
- Preserves platform height selection (`block.h <= fighterY + 0.35`) and player footprint overlap.
- Preserves movement blocking against raised blocks and finite 1/x walls.
- Preserves projectile/line-of-sight solidity checks, including the rule that a wall owner can shoot through their own wall.

## Integration

The browser's existing `groundAt`, `blocked`, and `solidAt` functions now delegate to the shared module. The rendering meshes remain in the browser; the shared world model contains only plain geometry data and pure calculations.

## Next

The server can now instantiate the same static map and apply the same collision/terrain queries. Dynamic wall lifecycle and attack occlusion still need to be modeled in the authoritative match state before the host simulation can be retired.
