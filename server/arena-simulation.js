'use strict';

const Gameplay = require('../public/arena-gameplay');
const Geometry = require('../public/arena-geometry');
const World = require('../public/arena-world');

const ARENA_SIZE = 24;
const FIGHTER_RADIUS = 0.55;
const FIGHTER_HEIGHT = 1.9;
const GRAVITY = 24;
const JUMP_SPEED = 9.5;

function createArena(options = {}) {
  const blocks = options.blocks || World.createBlocks(ARENA_SIZE);
  const walls = options.walls || [];
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const geometry = Geometry.create({
    blocks, walls, ARENA: options.arenaSize || ARENA_SIZE,
    FIGHTER_HEIGHT, clamp
  });
  return { blocks, walls, geometry };
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function stepMovement(fighter, input, dt, arena) {
  if (!fighter || !input || !arena || !arena.geometry) {
    throw new TypeError('fighter, input and server arena are required');
  }
  if (!Number.isFinite(dt) || dt <= 0 || dt > 0.1) {
    throw new RangeError('movement dt must be in (0, 0.1]');
  }
  if (fighter.alive === false) return fighter;

  let mx = Math.max(-1, Math.min(1, finite(input.mx)));
  let mz = Math.max(-1, Math.min(1, finite(input.mz)));
  if (input.aiming && input.aim) {
    fighter.face = Math.atan2(finite(input.aim.x) - fighter.x, finite(input.aim.z) - fighter.z);
  } else if (Math.hypot(mx, mz) > 0.1) {
    fighter.face = Math.atan2(mx, mz);
  }

  const oldX = fighter.x, oldZ = fighter.z;
  if (fighter.leap) {
    const leap = fighter.leap;
    leap.t += dt;
    const k = Math.min(1, leap.t / leap.T);
    const tx = leap.x0 + (leap.x1 - leap.x0) * k;
    const tz = leap.z0 + (leap.z1 - leap.z0) * k;
    const ty = leap.y0 + (leap.y1 - leap.y0) * k + 20 * k * (1 - k);
    const moved = arena.geometry.sweepMove(fighter.x, fighter.z, tx - fighter.x,
      tz - fighter.z, fighter.y, FIGHTER_RADIUS, ty);
    fighter.x = moved.x; fighter.z = moved.z; fighter.y = moved.y;
    if (k >= 1) {
      fighter.leap = null;
      fighter.vy = 0;
      fighter.y = arena.geometry.groundAt(fighter.x, fighter.z, FIGHTER_RADIUS, 20);
    }
  } else {
    const length = Math.hypot(mx, mz);
    if (length > 1) { mx /= length; mz /= length; }
    const kind = fighter.kind;
    const redSpeed = kind === 'exp'
      ? Gameplay.redMoveMultiplier(finite(fighter.surge), finite(fighter.overheat)) : 1;
    const speed = (fighter.d && fighter.d.speed || 1) *
      (fighter.boost > 0 ? 1.45 : 1) * redSpeed *
      (fighter.guard > 0 ? 0.7 : 1) * (fighter.held > 0 ? 0.15 : 1);
    const botDifficulty = Number.isFinite(fighter.difficulty) ? Math.max(0, Math.min(2, Math.floor(fighter.difficulty))) : 1;
    let baseSpeed = (fighter.bot ? [5, 6, 6.8][botDifficulty] : 7.2);
    let movementSpeed = baseSpeed * speed;
    if (fighter.dash) {
      const dash = fighter.dash;
      dash.t += dt;
      const angle = dash.t < dash.dur / 2 ? dash.a : dash.b;
      mx = Math.sin(angle); mz = Math.cos(angle);
      movementSpeed = dash.speed;
      if (dash.t > dash.dur) fighter.dash = null;
    }
    const moved = arena.geometry.sweepMove(fighter.x, fighter.z,
      mx * movementSpeed * dt, mz * movementSpeed * dt, fighter.y);
    fighter.x = moved.x; fighter.z = moved.z;

    const floor = arena.geometry.groundAt(fighter.x, fighter.z, FIGHTER_RADIUS, fighter.y);
    if (input.jump && fighter.y <= floor + 0.05) fighter.vy = JUMP_SPEED;
    fighter.vy = finite(fighter.vy) - GRAVITY * dt;
    fighter.y += fighter.vy * dt;
    if (fighter.y <= floor) { fighter.y = floor; fighter.vy = 0; }
  }

  fighter.vx = (fighter.x - oldX) / dt;
  fighter.vz = (fighter.z - oldZ) / dt;
  return fighter;
}

module.exports = {
  ARENA_SIZE, FIGHTER_RADIUS, FIGHTER_HEIGHT, GRAVITY, JUMP_SPEED,
  createArena, stepMovement
};
