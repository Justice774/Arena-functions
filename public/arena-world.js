(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaWorld = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function createDefaultArenaBlocks(arena = 24) {
    const blocks = [];
    const add = (x, z, w, d, h) => blocks.push({ x0: x - w / 2, x1: x + w / 2, z0: z - d / 2, z1: z + d / 2, h });
    add(0, 0, 9, 9, 1.2);
    add(0, 0, 5, 5, 2.4);
    for (const s of [-1, 1]) {
      add(13 * s, 13 * s, 6, 6, 1.4);
      add(13 * s, -13 * s, 6, 6, 2.6);
      add(13 * s, -7.8 * s, 3, 3, 1.3);
      add(11 * s, 0, 1.5, 7, 3.2);
      add(0, 13 * s, 7, 1.5, 3.2);
    }
    for (const s of [-1, 1]) {
      add(0, (arena + 0.5) * s, arena * 2 + 2, 1, 1.8);
      add((arena + 0.5) * s, 0, 1, arena * 2, 1.8);
    }
    return blocks;
  }

  function groundAt(x, z, radius, y, blocks) {
    let ground = 0;
    for (const block of blocks) {
      if (x + radius > block.x0 && x - radius < block.x1 &&
          z + radius > block.z0 && z - radius < block.z1 && block.h <= y + 0.35) {
        ground = Math.max(ground, block.h);
      }
    }
    return ground;
  }

  const PLAYER_HEIGHT = 1.9;

  function blocked(x, z, y, radius = 0.55, blocks = [], walls = []) {
    for (const block of blocks) {
      if (block.h > y + 0.35 && x + radius > block.x0 && x - radius < block.x1 &&
          z + radius > block.z0 && z - radius < block.z1) return true;
    }
    for (const wall of walls) {
      const dx = x - wall.x, dz = z - wall.z;
      const baseY = Number.isFinite(wall.baseY) ? wall.baseY : 0;
      if (Math.abs(dx * wall.nx + dz * wall.nz) < radius + 0.25 &&
          Math.abs(-dx * wall.nz + dz * wall.nx) < wall.half &&
          y < wall.h && y + PLAYER_HEIGHT > baseY) return true;
    }
    return false;
  }

  // Ownership never grants projectile/attack passage through a 1/x wall.
  // Keep the owner parameter for compatibility with existing simulation calls.
  function solidAt(x, y, z, _owner, blocks = [], walls = []) {
    return blocks.some(block => x > block.x0 && x < block.x1 && z > block.z0 && z < block.z1 && y < block.h) ||
      walls.some(wall => {
        const baseY = Number.isFinite(wall.baseY) ? wall.baseY : 0;
        return y >= baseY && y < wall.h &&
          Math.abs((x - wall.x) * wall.nx + (z - wall.z) * wall.nz) < 0.35 &&
          Math.abs(-(x - wall.x) * wall.nz + (z - wall.z) * wall.nx) < wall.half;
      });
  }

  return { createDefaultArenaBlocks, groundAt, blocked, solidAt };
});
