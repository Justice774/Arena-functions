'use strict';

const Gameplay = require('../public/arena-gameplay');
const { applyDamage } = require('./arena-lifecycle');

function isEnemy(owner, target) {
  return owner !== target && owner.team !== target.team && target.alive;
}

function damageOptions(state, owner, origin = owner) {
  return {
    difficulty: state.difficulty,
    canHit: (_source, target) => !state.arena.geometry.solidBlocksSegment(origin, target),
    onDamage: (target, damage, killed, source) => {
      if (typeof state.recordDamage === 'function') state.recordDamage(target, source, damage, killed);
    }
  };
}

function startBasicAttack(fighter, aim, state) {
  if (!fighter || !state || !fighter.alive || fighter.cd > 0 ||
      fighter.leap || fighter.dash) return false;
  if (fighter.kind === 'exp' && (fighter.surge > 0 || fighter.overheat > 0)) return false;

  if (!['root2','sq','exp','sin','inv','abs','tan'].includes(fighter.kind)) return false;
  void aim;
  fighter.cd = fighter.d.rate * (fighter.boost > 0 ? 0.6 : 1);

  if (fighter.kind === 'root2') {
    const full = fighter.squared > 0;
    if (full) fighter.squared--;
    state.effects.push({
      type: 'triangle', owner: fighter, x: fighter.x, y: fighter.y, z: fighter.z,
      angle: fighter.face, distance: 0.8, full, hit: new Set()
    });
    return true;
  }
  if (fighter.kind === 'sq') {
    if (fighter.seriesT <= 0) fighter.series = 0;
    const n = fighter.series % 3 + 1;
    fighter.series++;
    fighter.seriesT = 2.5;
    const point = aim && Number.isFinite(aim.x) && Number.isFinite(aim.z)
      ? clampAim(fighter, aim, 12, state) : { x: fighter.x, y: fighter.y, z: fighter.z };
    state.effects.push({
      type: 'zone', owner: fighter, x: point.x, y: point.y, z: point.z,
      radius: [0.9, 1.4, 2.3][n - 1], delay: 0.55,
      damage: [16, 24, 44][n - 1], tall: n * 1.5, square: true, t: 0
    });
    return true;
  }
  if (fighter.kind === 'inv') {
    resolvePull(fighter, state);
    return true;
  }
  if (fighter.kind === 'abs') {
    for (const side of [-1, 1]) {
      state.effects.push({
        type: 'spear', owner: fighter, x: fighter.x, y: fighter.y, z: fighter.z,
        angle: fighter.face + side * 0.09, distance: 0.6, totalDistance: 0,
        maxDistance: 14, speed: fighter.d.fly || 24, width: 0.95,
        bounce: 2, hit: new Set()
      });
    }
    return true;
  }
  if (fighter.kind === 'tan') {
    addPillars(state, fighter, fighter.face, 0.33, null);
    if (fighter.echo > 0) addPillars(state, fighter, fighter.face, 1.05, null);
    return true;
  }
  if (fighter.kind === 'exp') {
    state.effects.push({
      type: 'sprout', owner: fighter, t: 0,
      x: fighter.x, y: fighter.y, z: fighter.z, angle: fighter.face,
      distance: 0.6, totalDistance: 0.6, maxDistance: 10, width: Gameplay.RED_SPROUT_HIT_RADIUS,
      hit: false
    });
    return true;
  }

  const points = [];
  const nx = Math.sin(fighter.face), nz = Math.cos(fighter.face);
  let previous = { x: fighter.x, y: fighter.y + 1, z: fighter.z };
  for (let distance = 0.6; distance <= Gameplay.SIN_WHIP_LENGTH; distance += 0.2) {
    const offset = Math.sin(distance * 1.8) * 0.9 * Math.min(1, distance / 2);
    const point = {
      x: fighter.x + nx * distance + nz * offset,
      y: fighter.y + 1,
      z: fighter.z + nz * distance - nx * offset
    };
    if (state.arena.geometry.solidAt(point.x, point.y, point.z, fighter) ||
        state.arena.geometry.wallBlocksSegment(previous, point)) break;
    points.push(point);
    previous = point;
  }
  if (points.length < 2) return true;
  state.effects.push({
    type: 'whip', owner: fighter, t: 0,
    duration: Gameplay.SIN_WHIP_WINDUP,
    originY: fighter.y,
    crest: Gameplay.isSinCrest(state.elapsed),
    points, hit: false
  });
  return true;
}


function reachableBeforeWall(fighter, aim, maxDistance, state) {
  if (!aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.z)) return null;
  const dx = aim.x - fighter.x, dz = aim.z - fighter.z;
  const length = Math.hypot(dx, dz) || 1;
  const limit = Math.min(length, maxDistance);
  let point = null;
  for (let distance = Math.min(0.4, limit); distance <= limit + 1e-9; distance += 0.4) {
    const x = Math.max(-23, Math.min(23, fighter.x + dx / length * distance));
    const z = Math.max(-23, Math.min(23, fighter.z + dz / length * distance));
    const y = state.arena.geometry.groundAt(x, z, 0.55, 20);
    const from = { x: fighter.x, y: fighter.y, z: fighter.z };
    const to = { x, y, z };
    if (state.arena.geometry.wallBlocksSegment(from, to) ||
        state.arena.geometry.blocked(x, z, y)) break;
    point = { x, y, z };
  }
  return point;
}

function startAbility(fighter, key, aim, state) {
  if (!fighter || !state || !fighter.alive || fighter.leap || fighter.dash ||
      (key !== 'q' && key !== 'e')) return false;
  if (!['root2','sq','exp','sin','inv','abs','tan'].includes(fighter.kind)) return false;
  const wallPlacement = fighter.kind === 'inv' && key === 'e'
    ? validateWallPlacement(fighter, state) : null;
  if (fighter.kind === 'inv' && key === 'e' && !wallPlacement) return false;
  const cooldownKey = key === 'q' ? 'cdq' : 'cde';
  if (fighter[cooldownKey] > 0) return false;
  const abilityCooldown = fighter.d && fighter.d[key] && fighter.d[key][1];
  if (!Number.isFinite(abilityCooldown) || abilityCooldown <= 0) return false;
  fighter[cooldownKey] = abilityCooldown;

  if (fighter.kind === 'root2' && key === 'q') {
    const point = aim && Number.isFinite(aim.x) && Number.isFinite(aim.z)
      ? clampAim(fighter, aim, 10, state) : { x: fighter.x, y: fighter.y, z: fighter.z };
    state.effects.push({
      type: 'cage', owner: fighter, x: point.x, y: point.y, z: point.z,
      radius: 2.55, t: 0
    });
    return true;
  }
  if (fighter.kind === 'root2' && key === 'e') {
    fighter.squared = 2;
    return true;
  }
  if (fighter.kind === 'sq' && key === 'q') {
    const point = reach(fighter, aim, 13, state);
    fighter.leap = {
      x0: fighter.x, y0: fighter.y, z0: fighter.z,
      x1: point.x, y1: point.y, z1: point.z, t: 0, T: 0.8
    };
    return true;
  }
  if (fighter.kind === 'sq' && key === 'e') {
    fighter.guard = 2.5;
    return true;
  }
  if (fighter.kind === 'exp' && key === 'q') {
    const point = reachableBeforeWall(fighter, aim, 10, state);
    if (!point) return true;
    state.effects.push({
      type: 'field', owner: fighter, x: point.x, y: point.y, z: point.z,
      t: 0, nextTick: Gameplay.FIELD_FIRST_TICK, duration: Gameplay.FIELD_DURATION
    });
    return true;
  }
  if (fighter.kind === 'exp' && key === 'e') {
    fighter.surge = Gameplay.RED_SURGE_DURATION;
    fighter.overheat = Gameplay.RED_OVERHEAT_DURATION;
    fighter.keep = 4;
    return true;
  }
  if (fighter.kind === 'inv' && key === 'q') {
    const point = reach(fighter, aim, 11, state);
    fighter.x = point.x; fighter.y = point.y; fighter.z = point.z; fighter.vy = 0;
    return true;
  }
  if (fighter.kind === 'inv' && key === 'e') {
    state.arena.walls.push({ ...wallPlacement, owner: fighter, t: 4 });
    return true;
  }
  if (fighter.kind === 'abs' && key === 'q') {
    fighter.absorb = 1.5;
    return true;
  }
  if (fighter.kind === 'abs' && key === 'e') {
    fighter.dash = {
      t: 0, a: fighter.face + 0.7, b: fighter.face - 0.7,
      dur: 0.34, speed: 26, dmg: 16, label: 'излом', hit: new Set()
    };
    return true;
  }
  if (fighter.kind === 'tan' && key === 'q') {
    const once = new Set();
    for (const spread of [-0.4, 0, 0.4]) addPillars(state, fighter, fighter.face + spread, 0.5, once);
    return true;
  }
  if (fighter.kind === 'tan' && key === 'e') {
    fighter.echo = 4;
    return true;
  }
  if (fighter.kind === 'sin' && key === 'q') {
    for (let i = 0; i < 3; i++) {
      state.effects.push({
        type: 'ring', owner: fighter, x: fighter.x, y: fighter.y, z: fighter.z,
        t: -i * 0.3, angle: fighter.face, arc: Gameplay.SIN_ARC, hit: false
      });
    }
    return true;
  }
  if (fighter.kind === 'sin' && key === 'e') {
    fighter.shield = 1.3;
    fighter.boost = 1.3;
    return true;
  }
  return false;
}


function clampAim(fighter, aim, maxDistance, state) {
  const dx = aim.x - fighter.x, dz = aim.z - fighter.z;
  const length = Math.hypot(dx, dz) || 1;
  const scale = Math.min(1, maxDistance / length);
  const x = Math.max(-23.5, Math.min(23.5, fighter.x + dx * scale));
  const z = Math.max(-23.5, Math.min(23.5, fighter.z + dz * scale));
  return { x, z, y: state.arena.geometry.groundAt(x, z, 0.1, 20) };
}


function resolvePull(owner, state) {
  const nx = Math.sin(owner.face), nz = Math.cos(owner.face);
  for (let distance = 0.9; distance <= 11; distance += 0.3) {
    const x = owner.x + nx * distance, z = owner.z + nz * distance;
    if (state.arena.geometry.solidAt(x, owner.y + 1, z, owner)) return false;
    for (const target of state.fighters) {
      if (!isEnemy(owner, target) || target.shield > 0 ||
          Math.abs(target.y - owner.y) > 2.2 ||
          Math.hypot(target.x - x, target.z - z) > 1.05) continue;
      const actualDistance = Math.max(1, Math.hypot(target.x - owner.x, target.z - owner.z));
      const result = applyDamage(target,
        Math.max(7, Math.min(28, 70 / actualDistance)), owner,
        damageOptions(state, owner));
      if (result.applied && target.alive) {
        const pullDistance = Math.min(2.2, Math.max(0, actualDistance - 1.6));
        const nextX = target.x - (target.x - owner.x) / actualDistance * pullDistance;
        const nextZ = target.z - (target.z - owner.z) / actualDistance * pullDistance;
        if (!state.arena.geometry.blocked(nextX, nextZ, target.y)) {
          target.x = nextX;
          target.z = nextZ;
        }
      }
      return true;
    }
  }
  return false;
}

function stepSpear(effect, state, dt) {
  let remaining = effect.speed * dt;
  while (remaining > 1e-9) {
    const step = Math.min(0.3, remaining);
    remaining -= step;
    const nx = Math.sin(effect.angle), nz = Math.cos(effect.angle);
    const oldDistance = effect.distance;
    effect.distance += step;
    effect.totalDistance += step;
    const ox = effect.x + nx * oldDistance, oz = effect.z + nz * oldDistance;
    const px = effect.x + nx * effect.distance, pz = effect.z + nz * effect.distance;
    if (state.arena.geometry.solidAt(px, effect.y + 1, pz, effect.owner)) {
      if (effect.bounce <= 0) return true;
      effect.bounce--;
      const sideX = state.arena.geometry.solidAt(px, effect.y + 1, oz, effect.owner) &&
        !state.arena.geometry.solidAt(ox, effect.y + 1, pz, effect.owner);
      effect.angle = sideX ? -effect.angle : Math.PI - effect.angle;
      effect.x = ox; effect.z = oz; effect.distance = 0;
      effect.hit.clear();
      continue;
    }
    for (const target of state.fighters) {
      if (!isEnemy(effect.owner, target) || effect.hit.has(target) ||
          target.shield > 0 || Math.abs(target.y - effect.y) > 2.2 ||
          Math.hypot(target.x - px, target.z - pz) > effect.width) continue;
      effect.hit.add(target);
      applyDamage(target, 13, effect.owner, damageOptions(state, effect.owner));
    }
    if (effect.totalDistance >= effect.maxDistance) return true;
  }
  return false;
}

function stepTriangle(effect, state, dt) {
  const owner = effect.owner;
  effect.distance += 17 * dt;
  const nx = Math.sin(effect.angle), nz = Math.cos(effect.angle);
  const px = effect.x + nx * effect.distance;
  const pz = effect.z + nz * effect.distance;
  if (state.arena.geometry.solidAt(px, effect.y + 1, pz, owner)) return true;
  const tri = 2.2;
  for (const target of state.fighters) {
    if (!isEnemy(owner, target) || effect.hit.has(target) ||
        Math.abs(target.y - effect.y) > 2.2) continue;
    const dx = target.x - px, dz = target.z - pz;
    const along = dx * nx + dz * nz;
    const across = Math.abs(dx * nz - dz * nx);
    const wide = effect.full ? Math.min(-along, tri * 2 + along) : -along;
    if (along > 0.7 || along < -(effect.full ? tri * 2 : tri) - 0.5 ||
        across > Math.max(0, wide) + 0.7) continue;
    effect.hit.add(target);
    const tip = across < 0.55;
    const amount = (tip ? 28 * Math.SQRT2 : 28) * (effect.full ? 1.25 : 1);
    applyDamage(target, amount, owner, damageOptions(state, owner));
  }
  return effect.distance > 11;
}

function stepZone(effect, state, dt) {
  effect.t += dt;
  if (effect.t < effect.delay) return false;
  for (const target of state.fighters) {
    if (!isEnemy(effect.owner, target) || Math.abs(target.y - effect.y) >= 2) continue;
    const dx = target.x - effect.x, dz = target.z - effect.z;
    const inside = effect.square
      ? Math.abs(dx) < effect.radius + 0.4 && Math.abs(dz) < effect.radius + 0.4
      : dx * dx + dz * dz < (effect.radius + 0.4) ** 2;
    if (inside && !(effect.once && effect.once.has(target))) {
      applyDamage(target, effect.damage, effect.owner, damageOptions(state, effect.owner));
      if (effect.once) effect.once.add(target);
    }
  }
  return true;
}



function validateWallPlacement(fighter, state) {
  const nx = Math.sin(fighter.face), nz = Math.cos(fighter.face);
  const x = fighter.x + nx * 2.4, z = fighter.z + nz * 2.4;
  const half = 3, baseY = fighter.y, h = fighter.y + 2.6;
  for (let distance = -half; distance <= half + 1e-9; distance += 0.3) {
    const px = x + nz * distance, pz = z - nx * distance;
    if (Math.abs(px) > 23.4 || Math.abs(pz) > 23.4) return null;
    for (const block of state.arena.blocks) {
      if (block.h > baseY + 0.1 && px > block.x0 - 0.2 && px < block.x1 + 0.2 &&
          pz > block.z0 - 0.2 && pz < block.z1 + 0.2) return null;
    }
    for (const wall of state.arena.walls) {
      const dx = px - wall.x, dz = pz - wall.z;
      const wallBase = Number.isFinite(wall.baseY) ? wall.baseY : Math.max(0, wall.h - 2.6);
      if (h > wallBase && baseY < wall.h &&
          Math.abs(dx * wall.nx + dz * wall.nz) < 0.35 &&
          Math.abs(-dx * wall.nz + dz * wall.nx) < wall.half + 0.2) return null;
    }
  }
  for (const other of state.fighters) {
    if (other === fighter || !other.alive || h <= other.y || baseY >= other.y + 1.9) continue;
    const dx = other.x - x, dz = other.z - z;
    const normal = Math.abs(dx * nx + dz * nz);
    const tangent = Math.abs(-dx * nz + dz * nx);
    if (normal < 0.8 && tangent < half + 0.55) return null;
  }
  return { x, z, nx, nz, half, baseY, h };
}

function addPillars(state, owner, angle, delay, once) {
  for (let i = 1; i <= 4; i++) {
    const distance = i * 2.7;
    const x = owner.x + Math.sin(angle) * distance;
    const z = owner.z + Math.cos(angle) * distance;
    if (Math.abs(x) > 24 || Math.abs(z) > 24) break;
    state.effects.push({
      type: 'zone', owner, x, z,
      y: state.arena.geometry.groundAt(x, z, 0.1, 20),
      radius: 1.3, delay: delay + i * 0.06, damage: 21,
      tall: 5, square: false, once, t: 0
    });
  }
}

function reach(fighter, aim, maxDistance, state) {
  if (!aim || !Number.isFinite(aim.x) || !Number.isFinite(aim.z)) {
    return { x: fighter.x, y: fighter.y, z: fighter.z };
  }
  const dx = aim.x - fighter.x, dz = aim.z - fighter.z;
  const length = Math.hypot(dx, dz) || 1;
  for (let distance = Math.min(length, maxDistance); distance > 0; distance -= 0.4) {
    const x = Math.max(-23, Math.min(23, fighter.x + dx / length * distance));
    const z = Math.max(-23, Math.min(23, fighter.z + dz / length * distance));
    const y = state.arena.geometry.groundAt(x, z, 0.55, 20);
    if (!state.arena.geometry.blocked(x, z, y) && y <= fighter.y + 3.3) return { x, y, z };
  }
  return { x: fighter.x, y: fighter.y, z: fighter.z };
}

function stepSprout(effect, state, dt) {
  const owner = effect.owner;
  effect.t += dt;
  let remaining = Gameplay.sproutSpeed(effect.t) * dt;
  while (remaining > 1e-9) {
    const step = Math.min(0.3, remaining);
    remaining -= step;
    effect.distance += step;
    effect.totalDistance += step;
    const x = effect.x + Math.sin(effect.angle) * effect.distance;
    const z = effect.z + Math.cos(effect.angle) * effect.distance;
    if (state.arena.geometry.solidAt(x, effect.y + 1, z, owner)) return true;

    for (const target of state.fighters) {
      if (!isEnemy(owner, target) || target.shield > 0 ||
          Math.abs(target.y - effect.y) > 2.2 ||
          (target.x - x) ** 2 + (target.z - z) ** 2 > effect.width ** 2) continue;
      applyDamage(target, Gameplay.sproutDamage(effect.totalDistance - 0.6),
        owner, damageOptions(state, owner));
      return true;
    }
    if (effect.totalDistance >= effect.maxDistance) return true;
  }
  return false;
}

function stepWhip(effect, state) {
  const owner = effect.owner;
  if (effect.t < effect.duration) return false;
  if (!effect.hit) {
    let first = null, along = Infinity;
    for (const target of state.fighters) {
      if (!isEnemy(owner, target) || target.shield > 0 ||
          Math.abs(target.y - effect.originY) > 2.2) continue;
      let closestSq = Infinity, targetAlong = Infinity;
      for (let i = 0; i < effect.points.length; i++) {
        const point = effect.points[i];
        const dx = target.x - point.x, dz = target.z - point.z;
        const distanceSq = dx * dx + dz * dz;
        if (distanceSq < closestSq) {
          closestSq = distanceSq;
          targetAlong = i;
        }
      }
      if (closestSq <= Gameplay.SIN_WHIP_HIT_RADIUS ** 2 && targetAlong < along) {
        first = target;
        along = targetAlong;
      }
    }
    if (first) {
      applyDamage(first, Gameplay.sinWhipDamage(effect.crest), owner,
        damageOptions(state, owner));
    }
    effect.hit = true;
  }
  return effect.t >= effect.duration + 0.2;
}


function stepCage(effect, state, dt) {
  effect.t += dt;
  const owner = effect.owner;
  const origin = { x: effect.x, y: effect.y, z: effect.z };
  if (effect.t > 0.3 && effect.t < 1.1) {
    for (const target of state.fighters) {
      if (!isEnemy(owner, target) || Math.abs(target.y - effect.y) >= 2 ||
          Math.hypot(target.x - effect.x, target.z - effect.z) >= effect.radius ||
          state.arena.geometry.solidBlocksSegment(origin, target)) continue;
      target.held = 0.1;
    }
  }
  if (effect.t < 1.1) return false;
  for (const target of state.fighters) {
    if (!isEnemy(owner, target) || Math.abs(target.y - effect.y) >= 2 ||
        Math.hypot(target.x - effect.x, target.z - effect.z) >= effect.radius) continue;
    applyDamage(target, 40, owner, damageOptions(state, owner, origin));
  }
  return true;
}

function stepField(effect, state, dt) {
  const owner = effect.owner;
  if (!owner.alive) return true;
  effect.t += dt;
  const radius = Gameplay.fieldRadius(effect.t);
  while (effect.t >= effect.nextTick && effect.t <= effect.duration) {
    for (const target of state.fighters) {
      const dx = target.x - effect.x, dz = target.z - effect.z;
      if (!isEnemy(owner, target) || Math.abs(target.y - effect.y) >= 2 ||
          dx * dx + dz * dz > (radius + 0.4) ** 2) continue;
      applyDamage(target, 7, owner,
        damageOptions(state, owner, { x: effect.x, y: effect.y, z: effect.z }));
    }
    effect.nextTick += Gameplay.FIELD_TICK_INTERVAL;
  }
  return effect.t >= effect.duration;
}

function stepRing(effect, state, dt) {
  effect.t += dt;
  if (effect.t <= 0) return false;
  const radius = effect.t * 11;
  for (const target of state.fighters) {
    if (effect.hit || !isEnemy(effect.owner, target)) continue;
    const dx = target.x - effect.x, dz = target.z - effect.z;
    const distanceSq = dx * dx + dz * dz;
    const inner = Math.max(0, radius - 0.7), outer = radius + 0.7;
    if (distanceSq < inner * inner || distanceSq > outer * outer ||
        Math.abs(target.y - effect.y) >= 0.8 ||
        !Gameplay.angleWithinArc(Math.atan2(dx, dz), effect.angle, effect.arc)) continue;
    const from = { x: effect.x, y: effect.y, z: effect.z };
    const to = { x: target.x, y: target.y, z: target.z };
    let occluded = state.arena.geometry.wallBlocksSegment(from, to);
    const steps = Math.ceil(Math.hypot(dx, dz) / 0.25);
    for (let i = 1; !occluded && i < steps; i++) {
      const t = i / steps;
      if (state.arena.geometry.solidAt(
        from.x + dx * t, from.y + (target.y - from.y) * t + 0.4,
        from.z + dz * t, effect.owner
      )) occluded = true;
    }
    if (occluded) continue;
    applyDamage(target, 14, effect.owner, damageOptions(state, effect.owner, from));
    effect.hit = true;
  }
  return radius >= 10;
}

function stepCombatEffects(state, dt) {
  for (let i = state.arena.walls.length - 1; i >= 0; i--) {
    const wall = state.arena.walls[i];
    if (Number.isFinite(wall.t)) wall.t -= dt;
    if (wall.t <= 0) state.arena.walls.splice(i, 1);
  }
  for (let i = state.effects.length - 1; i >= 0; i--) {
    const effect = state.effects[i];
    let done = false;
    if (effect.type === 'spear') done = stepSpear(effect, state, dt);
    else if (effect.type === 'triangle') done = stepTriangle(effect, state, dt);
    else if (effect.type === 'cage') done = stepCage(effect, state, dt);
    else if (effect.type === 'zone') done = stepZone(effect, state, dt);
    else if (effect.type === 'sprout') done = stepSprout(effect, state, dt);
    else if (effect.type === 'field') done = stepField(effect, state, dt);
    else if (effect.type === 'ring') done = stepRing(effect, state, dt);
    else if (effect.type === 'whip') {
      effect.t += dt;
      done = stepWhip(effect, state);
    } else done = true;
    if (done) state.effects.splice(i, 1);
  }
}

module.exports = { startBasicAttack, startAbility, stepCombatEffects };
