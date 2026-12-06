(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaGeometry = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  
  const EPSILON = 1e-9;
  
  function finitePoint(point) {
    return !!point && [point.x, point.y, point.z].every(Number.isFinite);
  }
  
  // A barrier is a finite vertical segment in the XZ plane. nx/nz is its
  // horizontal normal; half is its half-length along the tangent.
  function segmentBlockedByBarrier(origin, target, barrier) {
    if (!finitePoint(origin) || !finitePoint(target) || !barrier) return false;
    const { x, z, nx, nz, half } = barrier;
    const topY = Number.isFinite(barrier.topY) ? barrier.topY : barrier.h;
    const baseY = Number.isFinite(barrier.baseY) ? barrier.baseY : 0;
    if (![x, z, nx, nz, half, topY, baseY].every(Number.isFinite) ||
        half < 0 || topY < baseY) return false;
  
    const normalLength = Math.hypot(nx, nz);
    if (normalLength < EPSILON) return false;
    const ux = nx / normalLength, uz = nz / normalLength;
    const tx = -uz, tz = ux;
    const sx = origin.x - x, sz = origin.z - z;
    const ex = target.x - x, ez = target.z - z;
    const startSide = sx * ux + sz * uz;
    const endSide = ex * ux + ez * uz;
    const sideDelta = endSide - startSide;
    const tangentStart = sx * tx + sz * tz;
    const tangentDelta = (ex - sx) * tx + (ez - sz) * tz;
    const verticalDelta = target.y - origin.y;
  
    // A segment lying in the barrier plane can still run through the finite
    // wall. Intersect its tangent interval with the wall's finite length.
    if (Math.abs(sideDelta) < EPSILON) {
      if (Math.abs(startSide) > EPSILON) return false;
      let lo = 0, hi = 1;
      if (Math.abs(tangentDelta) < EPSILON) {
        if (Math.abs(tangentStart) > half) return false;
      } else {
        const a = (-half - tangentStart) / tangentDelta;
        const b = (half - tangentStart) / tangentDelta;
        lo = Math.max(lo, Math.min(a, b));
        hi = Math.min(hi, Math.max(a, b));
        if (lo > hi) return false;
      }
      const y0 = origin.y + verticalDelta * lo;
      const y1 = origin.y + verticalDelta * hi;
      return Math.max(Math.min(y0, y1), baseY) <= Math.min(Math.max(y0, y1), topY);
    }
  
    // Crossing (including touching) the wall plane.
    const t = -startSide / sideDelta;
    if (t < -EPSILON || t > 1 + EPSILON) return false;
    const tangent = tangentStart + tangentDelta * t;
    const y = origin.y + verticalDelta * t;
    return Math.abs(tangent) <= half + EPSILON &&
      y >= baseY - EPSILON && y <= topY + EPSILON;
  }
  
  // The 1/x barrier is absolute: it blocks every damaging path, including
  // attacks launched by its owner. Keep the fourth argument for call-site
  // compatibility, but never use ownership as an occlusion bypass.
  function segmentBlockedByAnyBarrier(origin, target, barriers, _attacker) {
    if (!Array.isArray(barriers)) return false;
    return barriers.some(barrier => barrier && segmentBlockedByBarrier(origin, target, barrier));
  }
  
  return { segmentBlockedByBarrier, segmentBlockedByAnyBarrier };
  
});
