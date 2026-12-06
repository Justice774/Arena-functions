'use strict';

const DEFAULT_REGEN_PER_SECOND = 2;
const DEFAULT_REGEN_DELAY = 5;
const RESPAWN_DELAY = 3;
const SPAWN_SHIELD_SECONDS = 1.5;
const FIGHTER_RADIUS = 0.55;
const ARENA_SIZE = 24;
const PREFERRED_SPAWNS = [
  [-19,-19],[19,19],[-19,19],[19,-19],[0,-20],[0,20],[-20,0],[20,0]
];

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function chooseSpawn(fighter, fighters, arena, random = Math.random) {
  if (!arena || !arena.geometry) throw new TypeError('server arena is required');
  const candidates = PREFERRED_SPAWNS.slice();
  for (let ring = 0; ring <= 10; ring++) {
    for (let x = -20; x <= 20; x += 2) {
      for (const z of [-20 + ring * 2, 20 - ring * 2]) {
        if (Math.abs(z) <= 20) candidates.push([x, z]);
      }
    }
  }
  for (let ring = 1; ring <= 10; ring++) {
    for (let z = -20; z <= 20; z += 2) {
      for (const x of [-20 + ring * 2, 20 - ring * 2]) {
        if (Math.abs(x) <= 20) candidates.push([x, z]);
      }
    }
  }

  let best = null, bestDistance = -1;
  for (const [x, z] of candidates) {
    const y = arena.geometry.groundAt(x, z, FIGHTER_RADIUS, 20);
    if (arena.geometry.blocked(x, z, y, FIGHTER_RADIUS)) continue;
    let nearest = 99;
    for (const other of fighters || []) {
      if (other && other !== fighter && other.alive && Number.isFinite(other.x) && Number.isFinite(other.z)) {
        nearest = Math.min(nearest, Math.hypot(other.x - x, other.z - z));
      }
    }
    const score = nearest + clamp(finite(random(), 0.5), 0, 1) * 4;
    if (score > bestDistance) {
      bestDistance = score;
      best = { x, y, z };
    }
  }

  if (!best) {
    for (let x = -22; x <= 22 && !best; x++) {
      for (let z = -22; z <= 22; z++) {
        const y = arena.geometry.groundAt(x, z, FIGHTER_RADIUS, 20);
        if (!arena.geometry.blocked(x, z, y, FIGHTER_RADIUS)) {
          best = { x, y, z };
          break;
        }
      }
    }
  }
  if (!best) {
    best = {
      x: clamp(finite(fighter.x), -ARENA_SIZE + 0.6, ARENA_SIZE - 0.6),
      y: Math.max(0, finite(fighter.y)),
      z: clamp(finite(fighter.z), -ARENA_SIZE + 0.6, ARENA_SIZE - 0.6)
    };
  }
  return best;
}

function respawnFighter(fighter, fighters, arena, random) {
  const point = chooseSpawn(fighter, fighters, arena, random);
  Object.assign(fighter, point, {
    vx: 0, vy: 0, vz: 0, hp: fighter.maxHp, alive: true, dead: 0,
    calm: 0, shield: SPAWN_SHIELD_SECONDS, guard: 0, absorb: 0, boost: 0,
    squared: 0, keep: 0, x_: 0, lock: null, lockT: 0, sick: null,
    echo: 0, held: 0, series: 0, seriesT: 0, leap: null, dash: null,
    surge: 0, overheat: 0, cd: 0, cdq: 0, cde: 0
  });
  fighter.face = Math.atan2(-fighter.x, -fighter.z);
  return fighter;
}

function createFighterState(options = {}) {
  const descriptor = options.descriptor;
  if (!descriptor || !Number.isFinite(descriptor.hp) || descriptor.hp <= 0) {
    throw new TypeError('fighter descriptor with positive hp is required');
  }
  const maxHp = descriptor.hp;
  return {
    id: String(options.id || ''),
    kind: String(options.kind || ''),
    team: Number.isFinite(options.team) ? options.team : null,
    bot: options.bot === true,
    d: descriptor,
    maxHp, hp: maxHp, alive: true, dead: 0,
    x: finite(options.x), y: finite(options.y), z: finite(options.z),
    vx: 0, vy: 0, vz: 0, face: 0, kills: 0, deaths: 0,
    calm: 0, shield: SPAWN_SHIELD_SECONDS, guard: 0, absorb: 0,
    boost: 0, squared: 0, keep: 0, x_: 0, lock: null, lockT: 0,
    sick: null, echo: 0, held: 0, series: 0, seriesT: 0,
    leap: null, dash: null, surge: 0, overheat: 0,
    cd: 0, cdq: 0, cde: 0
  };
}

function stepLifecycle(fighter, dt, options = {}) {
  if (!fighter || !Number.isFinite(dt) || dt <= 0 || dt > 0.1) {
    throw new RangeError('fighter lifecycle dt must be in (0, 0.1]');
  }
  if (!fighter.alive) {
    fighter.dead = Math.max(0, finite(fighter.dead) - dt);
    if (fighter.dead <= 1e-9 && options.arena) {
      respawnFighter(fighter, options.fighters || [fighter], options.arena, options.random);
      return { respawned: true };
    }
    return { respawned: false };
  }

  const timers = [
    'cd','cdq','cde','shield','guard','absorb','boost','seriesT','keep',
    'echo','held','lockT','surge','overheat'
  ];
  for (const key of timers) fighter[key] = Math.max(0, finite(fighter[key]) - dt);
  if (fighter.calm > 0) fighter.calm = Math.max(0, fighter.calm - dt);
  else {
    const regen = Math.max(0, finite(options.regenPerSecond, DEFAULT_REGEN_PER_SECOND));
    fighter.hp = Math.min(fighter.maxHp, finite(fighter.hp) + regen * dt);
  }

  if (fighter.lockT <= 0 && fighter.keep <= 0) {
    fighter.x_ = 0;
    fighter.lock = null;
  }
  return { respawned: false };
}

function applyDamage(target, amount, source, options = {}) {
  if (!target || !target.alive || !Number.isFinite(amount) || amount <= 0) {
    return { applied: false, reason: 'protected' };
  }
  if (source === target) return { applied: false, reason: 'self_hit' };
  if (source && source.team != null && target.team != null && source.team === target.team) {
    return { applied: false, reason: 'friendly_fire' };
  }
  if (target.shield > 0) return { applied: false, reason: 'protected' };
  if (typeof options.canHit === 'function' && !options.canHit(source, target)) {
    return { applied: false, reason: 'blocked' };
  }

  target.calm = finite(options.regenDelay, DEFAULT_REGEN_DELAY);
  if (source) source.calm = finite(options.regenDelay, DEFAULT_REGEN_DELAY);
  if (target.absorb > 0) {
    target.hp = Math.min(target.maxHp, target.hp + amount * 0.5);
    return { applied: false, absorbed: true, healed: amount * 0.5 };
  }

  let damage = amount * (source && source.d ? finite(source.d.m, 1) : 1);
  if (target.guard > 0) damage *= 0.35;
  if (source && source.bot) {
    const scale = Array.isArray(options.botDamageScale)
      ? options.botDamageScale : [0.55, 0.75, 1];
    const difficulty = clamp(Math.floor(finite(options.difficulty, 1)), 0, 2);
    damage *= finite(scale[difficulty], 1);
  }
  if (!Number.isFinite(damage) || damage <= 0) {
    return { applied: false, reason: 'invalid_damage' };
  }
  target.hp -= damage;
  if (target.hp > 0) {
    if (typeof options.onDamage === 'function') options.onDamage(target, damage, false, source);
    return { applied: true, damage, killed: false };
  }

  target.hp = 0;
  target.alive = false;
  target.dead = RESPAWN_DELAY;
  target.deaths = finite(target.deaths) + 1;
  target.vx = target.vy = target.vz = 0;
  if (source && source !== target) {
    source.kills = finite(source.kills) + 1;
    const cap = Number.isFinite(source.maxHp) ? source.maxHp
      : (source.d && Number.isFinite(source.d.hp) ? source.d.hp : Infinity);
    source.hp = Math.min(cap, finite(source.hp) + 30);
  }
  if (typeof options.onDamage === 'function') options.onDamage(target, damage, true, source);
  return { applied: true, damage, killed: true, killerId: source && source.id || null };
}

module.exports = {
  DEFAULT_REGEN_PER_SECOND, DEFAULT_REGEN_DELAY, RESPAWN_DELAY,
  SPAWN_SHIELD_SECONDS, chooseSpawn, respawnFighter, createFighterState,
  stepLifecycle, applyDamage
};
