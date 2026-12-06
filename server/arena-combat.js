'use strict';

const Gameplay = require('../public/arena-gameplay');
const { applyDamage } = require('./arena-lifecycle');

function isEnemy(owner, target) {
  return owner !== target && owner.team !== target.team && target.alive;
}

function damageOptions(state, owner) {
  return {
    difficulty: state.difficulty,
    canHit: (_source, target) => !state.arena.geometry.solidBlocksSegment(owner, target)
  };
}

function startBasicAttack(fighter, aim, state) {
  if (!fighter || !state || !fighter.alive || fighter.cd > 0 ||
      fighter.leap || fighter.dash) return false;
  if (fighter.kind === 'exp' && (fighter.surge > 0 || fighter.overheat > 0)) return false;

  if (fighter.kind !== 'exp' && fighter.kind !== 'sin') return false;
  if (aim && Number.isFinite(aim.x) && Number.isFinite(aim.z)) {
    fighter.face = Math.atan2(aim.x - fighter.x, aim.z - fighter.z);
  }
  fighter.cd = fighter.d.rate * (fighter.boost > 0 ? 0.6 : 1);

  if (fighter.kind === 'exp') {
    state.effects.push({
      type: 'sprout', owner: fighter, t: 0,
      x: fighter.x, y: fighter.y, z: fighter.z, angle: fighter.face,
      distance: 0.6, totalDistance: 0.6, maxDistance: 10, width: 0.72,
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
    crest: Gameplay.isSinCrest(state.elapsed),
    points, hit: false
  });
  return true;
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
          Math.abs(target.y - owner.y) > 2.2) continue;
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
      if (closestSq <= 0.3025 && targetAlong < along) {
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

function stepCombatEffects(state, dt) {
  for (let i = state.effects.length - 1; i >= 0; i--) {
    const effect = state.effects[i];
    let done = false;
    if (effect.type === 'sprout') done = stepSprout(effect, state, dt);
    else if (effect.type === 'whip') {
      effect.t += dt;
      done = stepWhip(effect, state);
    } else done = true;
    if (done) state.effects.splice(i, 1);
  }
}

module.exports = { startBasicAttack, stepCombatEffects };
