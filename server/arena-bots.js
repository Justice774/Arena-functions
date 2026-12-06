'use strict';

const NAV = 48;
const JUMP_HEIGHT = 1.7;
const STEPS = [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]];
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const cellOf = v => clamp(Math.floor(v + 24), 0, NAV - 1);
const mid = i => i - 24 + 0.5;

function createBotContext(arena) {
  const floor = new Float32Array(NAV * NAV);
  const navHeights = new Float32Array(NAV * NAV);
  for (let j = 0; j < NAV; j++) {
    for (let i = 0; i < NAV; i++) {
      const index = j * NAV + i;
      const ground = arena.geometry.groundAt(mid(i), mid(j), 0.55, 99);
      floor[index] = ground;
      let height = ground;
      // Arena geometry is static during a match. Resolve wall obstruction once
      // here instead of scanning every wall for every cell on every A* search.
      for (const wall of arena.walls) {
        const baseY = Number.isFinite(wall.baseY) ? wall.baseY : Math.max(0, wall.h - 2.6);
        const dx = mid(i) - wall.x, dz = mid(j) - wall.z;
        if (ground < wall.h && ground + 1.9 > baseY &&
            Math.abs(dx * wall.nx + dz * wall.nz) < 0.8 &&
            Math.abs(-dx * wall.nz + dz * wall.nx) < wall.half + 0.55) {
          height = 99;
          break;
        }
      }
      navHeights[index] = height;
    }
  }
  return {
    arena, floor, navHeights,
    heights: new Float32Array(NAV * NAV),
    from: new Int32Array(NAV * NAV),
    queue: new Int32Array(NAV * NAV)
  };
}

function ensureAI(fighter) {
  if (!fighter.ai) {
    fighter.ai = { think: 0, strafe: 1, err: 0, nav: 0, path: null, targetId: null, targetScan: 0 };
  }
  return fighter.ai;
}

function navHeight(context, x, z) {
  return context.navHeights[cellOf(z) * NAV + cellOf(x)];
}

function findPath(fighter, target, context) {
  const heights = context.heights, from = context.from, queue = context.queue;
  heights.fill(-1);
  from.fill(-1);
  const height = (i, j) => {
    const n = j * NAV + i;
    if (heights[n] < 0) heights[n] = navHeight(context, mid(i), mid(j));
    return heights[n];
  };
  const start = cellOf(fighter.z) * NAV + cellOf(fighter.x);
  const goal = cellOf(target.z) * NAV + cellOf(target.x);
  heights[start] = fighter.y;
  from[start] = start;
  let head = 0, tail = 0, best = start, bestDistance = Infinity;
  queue[tail++] = start;

  while (head < tail) {
    const n = queue[head++], i = n % NAV, j = (n - i) / NAV;
    const distance = Math.hypot(mid(i) - target.x, mid(j) - target.z);
    if (distance < bestDistance) { bestDistance = distance; best = n; }
    if (n === goal) { best = n; break; }
    for (const [di, dj] of STEPS) {
      const a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= NAV || b >= NAV) continue;
      const next = b * NAV + a;
      if (from[next] >= 0 || height(a, b) > height(i, j) + JUMP_HEIGHT) continue;
      if (di && dj && (height(a, j) > height(i, j) + 0.35 ||
          height(i, b) > height(i, j) + 0.35)) continue;
      from[next] = n;
      queue[tail++] = next;
    }
  }

  const path = [];
  for (let n = best; n !== start && from[n] >= 0; n = from[n]) {
    const i = n % NAV, j = (n - i) / NAV;
    path.push({ x: mid(i), z: mid(j), h: height(i, j) });
  }
  return path.reverse();
}

function clearWay(fighter, target, geometry) {
  const dx = target.x - fighter.x, dz = target.z - fighter.z;
  const length = Math.hypot(dx, dz);
  if (Math.abs(target.y - fighter.y) > 0.35) return false;
  for (let d = 0.6; d < length; d += 0.6) {
    if (geometry.blocked(fighter.x + dx / length * d, fighter.z + dz / length * d, fighter.y)) return false;
  }
  return true;
}

function thinkBot(fighter, fighters, context, difficulty, dt, random = Math.random) {
  const ai = ensureAI(fighter);
  const geometry = context.arena.geometry;
  ai.targetScan -= dt;
  let target = ai.targetId ? fighters.find(other => other.id === ai.targetId) : null;
  if (ai.targetScan <= 0 || (ai.targetId && (!target || !target.alive || target.team === fighter.team))) {
    target = null;
    let best = Infinity;
    for (const other of fighters) {
      if (!other.alive || other === fighter || other.team === fighter.team) continue;
      const raw = Math.hypot(other.x - fighter.x, other.z - fighter.z) + other.hp * 0.03;
      if (raw >= best) continue;
      const score = raw + (geometry.sees(fighter, other) ? 0 : 8);
      if (score < best) { best = score; target = other; }
    }
    const previousTargetId = ai.targetId;
    ai.targetId = target ? target.id : null;
    if (ai.targetId !== previousTargetId) {
      ai.path = null;
      ai.nav = 0;
    }
    // Target selection is tactical, not a per-frame operation. Keep the
    // current target for 120 ms, while refreshing its line of sight below.
    ai.targetScan = 0.12;
  }
  if (!target) return { mx: 0, mz: 0, aiming: false, fire: false, q: false, e: false, jump: false };
  ai.think -= dt;
  if (ai.think <= 0) {
    ai.think = 0.5 + clamp(random(), 0, 1) * 0.9;
    ai.strafe = random() < 0.5 ? -1 : 1;
    ai.err = (random() * 2 - 1) * [0.28, 0.13, 0.04][difficulty];
  }

  const dx = target.x - fighter.x, dz = target.z - fighter.z;
  const distance = Math.hypot(dx, dz) || 1;
  const visible = geometry.sees(fighter, target);
  const lead = [0, 0.4, 0.75][difficulty] *
    (fighter.d.fly ? Math.hypot(dx, dz) / fighter.d.fly : fighter.d.delay || 0);
  const aimX = target.x + (target.vx || 0) * lead;
  const aimZ = target.z + (target.vz || 0) * lead;
  const angle = Math.atan2(aimX - fighter.x, aimZ - fighter.z) + ai.err;
  const aimLength = Math.hypot(aimX - fighter.x, aimZ - fighter.z);
  const aim = {
    x: fighter.x + Math.sin(angle) * aimLength,
    y: target.y,
    z: fighter.z + Math.cos(angle) * aimLength
  };
  const melee = fighter.d.range < 4;
  const want = fighter.d.range * (fighter.hp < fighter.d.hp * 0.3 && !melee ? 1.5 : 1);
  const toward = !visible ? 1 : distance > want + (melee ? 0 : 1) ? 1 :
    distance < want - (melee ? 1 : 2) ? -0.8 : 0;
  const side = ai.strafe * (!visible ? 0.6 : melee && distance > want ? 0.35 : 0.8);
  let mx = dx / distance * toward - dz / distance * side;
  let mz = dz / distance * toward + dx / distance * side;
  let pathJump = false;

  ai.nav -= dt;
  if (!visible || (distance > want + 1 && !clearWay(fighter, target, geometry))) {
    if (ai.nav <= 0 || !ai.path) {
      ai.path = findPath(fighter, target, context);
      ai.nav = 0.35;
    }
    const path = ai.path;
    while (path.length && Math.hypot(path[0].x - fighter.x, path[0].z - fighter.z) < 0.45 &&
        path[0].h <= fighter.y + 0.35) path.shift();
    if (path.length) {
      const waypoint = path[0], wx = waypoint.x - fighter.x, wz = waypoint.z - fighter.z;
      const length = Math.hypot(wx, wz) || 1;
      mx = wx / length; mz = wz / length;
      pathJump = waypoint.h > fighter.y + 0.35;
    } else { mx = 0; mz = 0; }
  }

  const low = fighter.hp < fighter.d.hp * 0.55;
  const roll = random();
  let q = false, e = false, qAim = aim;
  if (roll < dt * [0.5, 1.4, 3][difficulty]) {
    switch (fighter.kind) {
      case 'root2': q = visible && distance < 10; e = visible && distance < 10; break;
      case 'sin': q = distance < 8; e = low; break;
      case 'sq': q = distance > 5 && distance < 13; e = low && visible; break;
      case 'inv':
        q = low && distance < 7; e = low && visible;
        if (q) qAim = { x: fighter.x - dx, y: fighter.y, z: fighter.z - dz };
        break;
      case 'exp':
        q = visible && distance < 10;
        e = fighter.surge <= 0 && fighter.overheat <= 0 &&
          (low || distance > 5 && distance < 9);
        break;
      case 'abs':
        q = distance < 7 && fighter.hp < fighter.d.hp * 0.8;
        e = distance > 4 && distance < 9 && visible;
        break;
      case 'tan': q = distance < 11 && visible; e = distance < 12; break;
    }
  }
  const jump = pathJump || random() < dt * [0, 0.15, 0.4][difficulty];
  return {
    mx, mz, aiming: true, aim, qAim, fire: visible && distance < fighter.d.max,
    q, e, jump
  };
}

module.exports = { createBotContext, thinkBot, findPath };
