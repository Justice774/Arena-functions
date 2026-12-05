'use strict';

// Pure geometry shared by the authoritative simulation and browser renderer.
// A barrier is represented by its centre, horizontal normal, half-length
// along its tangent, and vertical extent [baseY, topY].
function segmentBlockedByBarrier(origin, target, barrier) {
  if (!origin || !target || !barrier) return false;
  const values = [origin.x, origin.y, origin.z, target.x, target.y, target.z, barrier.x, barrier.z, barrier.nx, barrier.nz, barrier.half, barrier.h];
  if (!values.every(Number.isFinite) || barrier.half < 0 || barrier.h < 0) return false;
  const normalLength = Math.hypot(barrier.nx, barrier.nz);
  if (normalLength < 1e-9) return false;
  const nx = barrier.nx / normalLength, nz = barrier.nz / normalLength;
  const dx = target.x - origin.x, dz = target.z - origin.z;
  const startSide = (origin.x - barrier.x) * nx + (origin.z - barrier.z) * nz;
  const endSide = (target.x - barrier.x) * nx + (target.z - barrier.z) * nz;
  const denominator = startSide - endSide;
  let t;
  if (Math.abs(denominator) < 1e-9) {
    if (Math.abs(startSide) > 1e-7) return false;
    t = 0.5;
  } else {
    t = startSide / denominator;
    if (t < 0 || t > 1) return false;
  }
  const x = origin.x + dx * t, z = origin.z + dz * t;
  const y = origin.y + (target.y - origin.y) * t;
  const tangentDistance = Math.abs(-(x - barrier.x) * nz + (z - barrier.z) * nx);
  const baseY = Number.isFinite(barrier.baseY) ? barrier.baseY : 0;
  return tangentDistance <= barrier.half && y >= baseY && y <= barrier.h;
}
module.exports = { segmentBlockedByBarrier };
