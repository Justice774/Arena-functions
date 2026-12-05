(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaMovement = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  
  // Pure extraction of the ground-movement branch from public/index.html:updateFighter.
  // Collision and terrain are supplied as plain callbacks so browser and server
  // adapters can use the same movement rules without importing Three.js or DOM.
  const DEFAULT_ARENA_LIMIT = 23.4; // ARENA (24) - original player collision margin (.6)
  const DEFAULT_RADIUS = 0.55;
  const DEFAULT_JUMP_SPEED = 9.5;
  const DEFAULT_GRAVITY = 24;
  
  function finiteNumber(value) { return typeof value === 'number' && Number.isFinite(value); }
  function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
  
  function stepGroundMovement(state, input, world, dt, options = {}) {
    if (!state || !input || !world || typeof world.blocked !== 'function' || typeof world.groundAt !== 'function') {
      throw new TypeError('state, input and world collision functions are required');
    }
    if (!finiteNumber(dt) || dt <= 0 || dt > 0.1) throw new RangeError('dt must be in (0, 0.1]');
    for (const key of ['x', 'y', 'z', 'vy']) if (!finiteNumber(state[key])) throw new TypeError('Invalid movement state: ' + key);
    for (const key of ['mx', 'mz', 'speed']) if (!finiteNumber(input[key])) throw new TypeError('Invalid movement input: ' + key);
    const arenaLimit = options.arenaLimit ?? DEFAULT_ARENA_LIMIT;
    const radius = options.radius ?? DEFAULT_RADIUS;
    const jumpSpeed = options.jumpSpeed ?? DEFAULT_JUMP_SPEED;
    const gravity = options.gravity ?? DEFAULT_GRAVITY;
    if (![arenaLimit, radius, jumpSpeed, gravity].every(finiteNumber) || arenaLimit <= 0 || radius < 0 || jumpSpeed < 0 || gravity < 0) {
      throw new RangeError('Invalid movement options');
    }
  
    let mx = input.mx, mz = input.mz;
    const length = Math.hypot(mx, mz);
    if (length > 1) { mx /= length; mz /= length; }
    const oldX = state.x, oldZ = state.z;
    const nx = state.x + mx * input.speed * dt;
    const nz = state.z + mz * input.speed * dt;
    const trapped = world.blocked(state.x, state.z, state.y, radius);
    let x = state.x, z = state.z;
    // Preserve the original axis-separated collision resolution and trapped escape.
    if (trapped || !world.blocked(nx, state.z, state.y, radius)) x = clamp(nx, -arenaLimit, arenaLimit);
    if (trapped || !world.blocked(x, nz, state.y, radius)) z = clamp(nz, -arenaLimit, arenaLimit);
  
    const ground = world.groundAt(x, z, radius, state.y);
    if (!finiteNumber(ground)) throw new TypeError('groundAt must return a finite height');
    let vy = state.vy;
    if (input.jumpWish && state.y <= ground + 0.05) vy = jumpSpeed;
    vy -= gravity * dt;
    let y = state.y + vy * dt;
    if (y <= ground) { y = ground; vy = 0; }
    return {
      x, y, z, vy,
      vx: (x - oldX) / dt, vz: (z - oldZ) / dt,
      grounded: y <= ground
    };
  }
  
  function stepLeap(leap, dt) {
    if (!leap || !finiteNumber(dt) || dt <= 0 || !finiteNumber(leap.t) || !finiteNumber(leap.T) || leap.T <= 0) {
      throw new TypeError('Invalid leap state');
    }
    const t = leap.t + dt;
    const k = Math.min(1, t / leap.T);
    return {
      t, done: k >= 1,
      x: leap.x0 + (leap.x1 - leap.x0) * k,
      y: leap.y0 + (leap.y1 - leap.y0) * k + 20 * k * (1 - k),
      z: leap.z0 + (leap.z1 - leap.z0) * k
    };
  }
  
  return {
    DEFAULT_ARENA_LIMIT, DEFAULT_RADIUS, DEFAULT_JUMP_SPEED, DEFAULT_GRAVITY,
    stepGroundMovement, stepLeap
  };
  
});
