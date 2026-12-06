'use strict';

// Server-owned, deterministic match core. Network adapters only submit validated
// input; clients never submit positions, health, kills, or collision outcomes.
const { stepGroundMovement, stepLeap } = require('./movement');
const { createDefaultArenaBlocks, groundAt, blocked, solidAt } = require('./arena-world');
const { segmentBlockedByAnyBarrier } = require('./arena-geometry');
const { CLASS_RULES, classRules, damageFor } = require('./combat');

const TICK_RATE = 60;
const STEP_SECONDS = 1 / TICK_RATE;
const MAX_FRAME_SECONDS = 0.25;
const MAX_CATCH_UP_TICKS = 5;
const MAX_HUMAN_PLAYERS = 10;
const MAX_BOTS = 8;
const ARENA_HALF_SIZE = 23.4;
const PLAYER_SPEED = 7.2;
const MAX_INPUT_SEQ = 1e9;
const MATCH_SECONDS = 300;
const FRAG_GOAL = 7;
const RESPAWN_SECONDS = 3;
const REGEN_PER_SECOND = 2;
const SPAWN_POINTS = [[-19,-19],[19,19],[-19,19],[19,-19],[0,-20],[0,20],[-20,0],[20,0]];
const ACTION_TYPES = new Set(['attack', 'skillQ', 'skillE', 'jump']);

function finite(value, min, max) {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validateInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const keys = Object.keys(input);
  const allowed = new Set(['seq', 'mx', 'mz', 'aimX', 'aimZ', 'attack', 'skillQ', 'skillE', 'jump', 'actions']);
  if (keys.some(key => !allowed.has(key))) return false;
  if (!Number.isSafeInteger(input.seq) || input.seq < 1 || input.seq > MAX_INPUT_SEQ) return false;
  if (!finite(input.mx, -1, 1) || !finite(input.mz, -1, 1)) return false;
  if (!finite(input.aimX, -100, 100) || !finite(input.aimZ, -100, 100)) return false;
  if (!['attack', 'skillQ', 'skillE', 'jump'].every(key => input[key] === undefined || typeof input[key] === 'boolean')) return false;
  if (input.actions !== undefined) {
    if (!Array.isArray(input.actions) || input.actions.length > 8) return false;
    let previous = 0;
    for (const action of input.actions) {
      if (!action || typeof action !== 'object' || Array.isArray(action) ||
          Object.keys(action).some(key => !['seq', 'type'].includes(key)) ||
          !Number.isSafeInteger(action.seq) || action.seq < 1 || action.seq > MAX_INPUT_SEQ ||
          action.seq <= previous || !ACTION_TYPES.has(action.type)) return false;
      previous = action.seq;
    }
  }
  return true;
}

function makeFighter({ id, name, kind = 'root2', bot = false, x = 0, z = 0 }) {
  if (typeof id !== 'string' || !id || id.length > 64) throw new TypeError('Invalid fighter id');
  const safeKind = Object.prototype.hasOwnProperty.call(CLASS_RULES, kind) ? kind : 'root2';
  const rules = classRules(safeKind);
  return {
    id, name: String(name || 'Игрок').slice(0, 14), kind: safeKind, bot: !!bot,
    x, y: 0, z, vx: 0, vy: 0, vz: 0, face: 0,
    hp: rules.hp, maxHp: rules.hp, alive: true, kills: 0, deaths: 0,
    guard: 0, absorb: 0, calm: 0, shield: 1.5, boost: 0, keep: 0, echo: 0, squared: 0, surge: 0, overheat: 0, leap: null, dash: null, x_: 0, lockId: null, lockT: 0, sick: null, series: 0, seriesT: 0, held: 0, respawnAt: null,
    cooldowns: { attack: 0, skillQ: 0, skillE: 0 },
    input: { seq: 0, mx: 0, mz: 0, aimX: x, aimZ: z, attack: false, skillQ: false, skillE: false, jump: false },
    lastInputAt: 0, lastActionSeq: 0, pendingActions: [], previousButtons: { attack: false, skillQ: false, skillE: false, jump: false }, grounded: true
  };
}

class MatchRoom {
  constructor({ id, mode = 'frags', seed = 1, maxPlayers = MAX_HUMAN_PLAYERS, difficulty = 1 } = {}) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) throw new TypeError('Invalid room id');
    if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > MAX_HUMAN_PLAYERS) throw new RangeError('maxPlayers must be 1..10');
    this.id = id;
    this.mode = mode === 'time' ? 'time' : 'frags';
    this.seed = Number.isSafeInteger(seed) ? seed >>> 0 : 1;
    this.maxPlayers = maxPlayers;
    if (!Number.isInteger(difficulty) || difficulty < 0 || difficulty > 2) throw new RangeError('difficulty must be 0..2');
    this.difficulty = difficulty;
    this.fighters = new Map();
    this.blocks = createDefaultArenaBlocks();
    this.walls = [];
    this.projectiles = [];
    this.projectileSeq = 0;
    this.triangles = [];
    this.triangleSeq = 0;
    this.zones = [];
    this.zoneSeq = 0;
    this.cages = [];
    this.cageSeq = 0;
    this.rings = [];
    this.ringSeq = 0;
    this.whips = [];
    this.whipSeq = 0;
    this.fields = [];
    this.fieldSeq = 0;
    this.tick = 0;
    this.snapshotVersion = 0;
    this.elapsed = 0;
    this.status = 'lobby';
    this.events = [];
    this.winnerId = null;
  }

  addPlayer({ id, name, kind, x, z }) {
    if (this.status === 'playing') throw new Error('Match already started');
    if (this.fighters.has(id)) throw new Error('Player already in room');
    const humans = [...this.fighters.values()].filter(f => !f.bot).length;
    if (humans >= this.maxPlayers) throw new Error('Room is full');
    const fighter = makeFighter({ id, name, kind, x, z });
    fighter.y = groundAt(fighter.x, fighter.z, 0.55, 10, this.blocks);
    fighter.grounded = true;
    this.fighters.set(id, fighter);
    return fighter;
  }

  addBot({ id, name, kind, x, z }) {
    if (this.status === 'playing') throw new Error('Match already started');
    const bots = [...this.fighters.values()].filter(f => f.bot).length;
    if (bots >= MAX_BOTS) throw new Error('Bot limit reached');
    if (this.fighters.has(id)) throw new Error('Fighter already exists');
    const fighter = makeFighter({ id, name, kind, bot: true, x, z });
    fighter.y = groundAt(fighter.x, fighter.z, 0.55, 10, this.blocks);
    fighter.grounded = true;
    this.fighters.set(id, fighter);
    return fighter;
  }

  start() {
    if (this.status !== 'lobby') return false;
    if (![...this.fighters.values()].some(f => !f.bot)) throw new Error('At least one human player is required');
    this.status = 'playing';
    this.elapsed = 0;
    return true;
  }

  submitInput(playerId, input, receivedAtMs) {
    if (this.status !== 'playing' || !validateInput(input)) return false;
    const fighter = this.fighters.get(playerId);
    if (!fighter || fighter.bot || !fighter.alive) return false;
    if (input.seq <= fighter.input.seq) return false;
    const newActions = (input.actions || []).filter(action => action.seq > fighter.lastActionSeq);
    if (fighter.pendingActions.length + newActions.length > 32) return false;
    fighter.input = {
      seq: input.seq, mx: input.mx, mz: input.mz,
      aimX: input.aimX, aimZ: input.aimZ,
      attack: input.attack === true, skillQ: input.skillQ === true,
      skillE: input.skillE === true, jump: input.jump === true
    };
    for (const action of newActions) {
      fighter.pendingActions.push({ seq: action.seq, type: action.type });
      fighter.lastActionSeq = action.seq;
    }
    fighter.lastInputAt = finite(receivedAtMs, 0, Number.MAX_SAFE_INTEGER) ? receivedAtMs : 0;
    return true;
  }

  removePlayer(playerId) {
    const fighter = this.fighters.get(playerId);
    if (!fighter || fighter.bot) return false;
    this.fighters.delete(playerId);
    const owned = this.walls.filter(wall => wall.owner === playerId);
    this.walls = this.walls.filter(wall => wall.owner !== playerId);
    this.projectiles = this.projectiles.filter(projectile => projectile.owner !== playerId);
    this.triangles = this.triangles.filter(triangle => triangle.owner !== playerId);
    this.zones = this.zones.filter(zone => zone.owner !== playerId);
    this.cages = this.cages.filter(cage => cage.owner !== playerId);
    this.rings = this.rings.filter(ring => ring.owner !== playerId);
    this.whips = this.whips.filter(whip => whip.owner !== playerId);
    this.fields = this.fields.filter(field => field.owner !== playerId);
    for (const wall of owned) this.events.push({ tick: this.tick, type: 'barrier_remove', ownerId: playerId, expiresAt: wall.expiresAt });
    if (this.events.length > 256) this.events.splice(0, this.events.length - 256);
    return true;
  }

  addBarrier({ ownerId, x, z, nx, nz, half = 3, height = 2.6, baseY = 0, duration = 4 }) {
    if (!this.fighters.has(ownerId) ||
        ![x, z, nx, nz, half, height, baseY, duration].every(Number.isFinite) ||
        Math.hypot(nx, nz) < 1e-9 || half <= 0 || half > 20 ||
        height <= 0 || height > 20 || ownerId === undefined || duration <= 0 || duration > 30) {
      throw new TypeError('Invalid barrier geometry or owner');
    }
    const barrier = {
      owner: ownerId, x, z, nx, nz, half, h: this.fighters.get(ownerId).y + height, baseY,
      expiresAt: this.elapsed + duration
    };
    this.walls.push(barrier);
    this.events.push({ tick: this.tick, type: 'barrier_add', barrier: { ...barrier } });
    if (this.events.length > 256) this.events.splice(0, this.events.length - 256);
    return barrier;
  }

  applyDamage({ attackerId, targetId, amount, origin }) {
    const attacker = this.fighters.get(attackerId);
    const target = this.fighters.get(targetId);
    if (this.status !== 'playing' || !attacker || !target || attacker === target ||
        !target.alive || target.shield > 0 || !finite(amount, Number.EPSILON, 1000)) return false;
    const source = origin || { x: attacker.x, y: attacker.y + 1, z: attacker.z };
    const destination = { x: target.x, y: target.y + 1, z: target.z };
    if (![source.x, source.y, source.z].every(Number.isFinite) ||
        segmentBlockedByAnyBarrier(source, destination, this.walls, attackerId)) return false;
    const damage = damageFor(attacker.kind, amount, {
      guard: target.guard > 0, bot: attacker.bot, difficulty: this.difficulty
    });
    target.calm = 5;
    attacker.calm = 5;
    if (target.absorb > 0) {
      target.hp = Math.min(target.maxHp, target.hp + amount * 0.5);
      return false;
    }
    target.hp = Math.max(0, target.hp - damage);
    this.events.push({ tick: this.tick, type: 'damage', attackerId, targetId, amount: damage });
    if (target.hp <= 0) {
      target.alive = false;
      target.respawnAt = this.elapsed + RESPAWN_SECONDS;
      target.deaths++;
      attacker.kills++;
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + 30);
      this.events.push({ tick: this.tick, type: 'kill', attackerId, targetId });
      if (this.mode === 'frags' && attacker.kills >= FRAG_GOAL) this.finish(attackerId);
    }
    return true;
  }

  reachablePoint(fighter, maxDistance) {
    const dx = fighter.input.aimX - fighter.x, dz = fighter.input.aimZ - fighter.z;
    const length = Math.hypot(dx, dz) || 1;
    for (let distance = Math.min(length, maxDistance); distance > 0; distance -= 0.4) {
      const x = Math.max(-ARENA_HALF_SIZE + 1, Math.min(ARENA_HALF_SIZE - 1, fighter.x + dx / length * distance));
      const z = Math.max(-ARENA_HALF_SIZE + 1, Math.min(ARENA_HALF_SIZE - 1, fighter.z + dz / length * distance));
      const y = groundAt(x, z, 0.55, 20, this.blocks);
      if (!blocked(x, z, y, 0.55, this.blocks, this.walls) && y <= fighter.y + 3.3) return { x, y, z };
    }
    return null;
  }

  reachablePointBeforeBarrier(fighter, maxDistance) {
    const dx = fighter.input.aimX - fighter.x, dz = fighter.input.aimZ - fighter.z;
    const length = Math.hypot(dx, dz) || 1;
    const limit = Math.min(length, maxDistance);
    const start = { x: fighter.x, y: fighter.y + 0.55, z: fighter.z };
    let reachable = null;
    for (let distance = Math.min(0.4, limit); distance <= limit + 1e-9; distance += 0.4) {
      const x = Math.max(-ARENA_HALF_SIZE + 1, Math.min(ARENA_HALF_SIZE - 1, fighter.x + dx / length * distance));
      const z = Math.max(-ARENA_HALF_SIZE + 1, Math.min(ARENA_HALF_SIZE - 1, fighter.z + dz / length * distance));
      const y = groundAt(x, z, 0.55, 20, this.blocks);
      const end = { x, y: y + 0.55, z };
      if (segmentBlockedByAnyBarrier(start, end, this.walls, fighter.id) ||
          blocked(x, z, y, 0.55, this.blocks, this.walls) || y > fighter.y + 3.3) break;
      reachable = { x, y, z };
    }
    return reachable;
  }

  addZone({ owner, x, y, z, r, rot = 0, square = false, delay, damage, label, tall = 5, once = null }) {
    const zone = {
      id: ++this.zoneSeq, owner, x, y, z, r, rot, square,
      delay, t: 0, damage, label: String(label || '').slice(0, 32), tall,
      once: once instanceof Set ? once : null
    };
    this.zones.push(zone);
    return zone;
  }

  updateCages(dt) {
    for (let i = this.cages.length - 1; i >= 0; i--) {
      const cage = this.cages[i];
      cage.t += dt;
      if (cage.t > 0.3 && cage.t < 1.1) {
        for (const target of this.fighters.values()) {
          if (target.id === cage.owner || !target.alive || target.shield > 0 ||
              Math.abs(target.y - cage.y) >= 2 ||
              Math.hypot(target.x - cage.x, target.z - cage.z) >= cage.radius) continue;
          target.held = 0.1;
        }
      }
      if (cage.t >= 1.1) {
        for (const target of this.fighters.values()) {
          if (target.id === cage.owner || !target.alive ||
              Math.abs(target.y - cage.y) >= 2 ||
              Math.hypot(target.x - cage.x, target.z - cage.z) >= cage.radius) continue;
          this.applyDamage({ attackerId: cage.owner, targetId: target.id, amount: 40 });
          this.events.push({ tick: this.tick, type: 'cage_hit', cageId: cage.id, attackerId: cage.owner, targetId: target.id });
        }
        this.events.push({ tick: this.tick, type: 'cage_end', cageId: cage.id, owner: cage.owner });
        this.cages.splice(i, 1);
      }
    }
  }

  updateFields(dt) {
    for (let i = this.fields.length - 1; i >= 0; i--) {
      const field = this.fields[i];
      const owner = this.fighters.get(field.owner);
      if (!owner || !owner.alive) { this.fields.splice(i, 1); continue; }
      field.t += dt;
      const radius = Math.min(field.maxRadius, field.startRadius + Math.max(0, field.t - 0.8) * 0.72);
      while (field.t >= field.nextTick && field.t <= field.duration) {
        for (const target of this.fighters.values()) {
          if (target.id === field.owner || !target.alive || Math.abs(target.y - field.y) >= 2 || Math.hypot(target.x - field.x, target.z - field.z) > radius + 0.4) continue;
          this.applyDamage({ attackerId: field.owner, targetId: target.id, amount: 7, origin: { x: field.x, y: field.y + 1, z: field.z } });
          this.events.push({ tick: this.tick, type: 'field_tick', fieldId: field.id, attackerId: field.owner, targetId: target.id, radius });
        }
        field.nextTick += 0.5;
      }
      if (field.t >= field.duration) { this.events.push({ tick: this.tick, type: 'field_end', fieldId: field.id, owner: field.owner }); this.fields.splice(i, 1); }
    }
  }

  updateRings(dt) {
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const ring = this.rings[i];
      ring.t += dt;
      if (ring.t > 0) {
        const radius = ring.t * 11;
        for (const target of this.fighters.values()) {
          if (ring.hit.length > 0 || target.id === ring.owner || !target.alive || ring.hit.includes(target.id)) continue;
          const distance = Math.hypot(target.x - ring.x, target.z - ring.z);
          const dy = target.y + 0.4 - ring.y;
          const dx = target.x - ring.x, dz = target.z - ring.z;
          const delta = Math.atan2(Math.sin(Math.atan2(dx, dz) - ring.angle), Math.cos(Math.atan2(dx, dz) - ring.angle));
          let occluded = false;
          const steps = Math.ceil(distance / 0.25);
          for (let step = 1; step < steps; step++) {
            const t = step / steps;
            const x = ring.x + dx * t, y = ring.y + (target.y + 0.4 - ring.y) * t, z = ring.z + dz * t;
            if (solidAt(x, y, z, ring.owner, this.blocks, this.walls)) { occluded = true; break; }
          }
          if (Math.abs(distance - radius) < 0.7 && dy > -0.8 && dy < 0.8 &&
              Math.abs(delta) <= (ring.arc || Math.PI) && !occluded) {
            ring.hit.push(target.id);
            this.applyDamage({ attackerId: ring.owner, targetId: target.id, amount: 14 });
            this.events.push({ tick: this.tick, type: 'ring_hit', ringId: ring.id, attackerId: ring.owner, targetId: target.id });
          }
        }
        if (radius >= 10) this.rings.splice(i, 1);
      }
    }
  }

  attackSquares(fighter) {
    if (fighter.seriesT <= 0) fighter.series = 0;
    const n = fighter.series % 3 + 1;
    fighter.series++;
    fighter.seriesT = 2.5;
    const dx = fighter.input.aimX - fighter.x, dz = fighter.input.aimZ - fighter.z;
    const length = Math.hypot(dx, dz) || 1;
    const distance = Math.min(length, 12);
    const x = Math.max(-ARENA_HALF_SIZE + 0.5, Math.min(ARENA_HALF_SIZE - 0.5, fighter.x + dx / length * distance));
    const z = Math.max(-ARENA_HALF_SIZE + 0.5, Math.min(ARENA_HALF_SIZE - 0.5, fighter.z + dz / length * distance));
    const y = groundAt(x, z, 0.1, 20, this.blocks);
    this.addZone({ owner: fighter.id, x, y, z, r: [0.9, 1.4, 2.3][n - 1],
      square: true, delay: 0.55, damage: [16, 24, 44][n - 1], label: `${n}²`, tall: n * 1.5 });
  }

  attackPillars(fighter, angle, delay, once = null) {
    for (let i = 1; i <= 4; i++) {
      const distance = i * 2.7;
      const x = fighter.x + Math.sin(angle) * distance;
      const z = fighter.z + Math.cos(angle) * distance;
      if (Math.abs(x) > ARENA_HALF_SIZE || Math.abs(z) > ARENA_HALF_SIZE) break;
      const y = groundAt(x, z, 0.1, 20, this.blocks);
      this.addZone({ owner: fighter.id, x, y, z, r: 1.3, delay: delay + i * 0.06,
        damage: 21, label: `period ${i}`, tall: 5, once });
    }
  }

  updateZones(dt) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const zone = this.zones[i];
      zone.t += dt;
      if (zone.t < zone.delay) continue;
      for (const target of this.fighters.values()) {
        if (target.id === zone.owner || !target.alive || Math.abs(target.y - zone.y) >= 2 ||
            (zone.once && zone.once.has(target.id))) continue;
        const dx = target.x - zone.x, dz = target.z - zone.z;
        const c = Math.cos(zone.rot), n = Math.sin(zone.rot);
        const inside = zone.square
          ? Math.abs(dx * c - dz * n) < zone.r + 0.4 && Math.abs(dx * n + dz * c) < zone.r + 0.4
          : Math.hypot(dx, dz) < zone.r + 0.4;
        if (!inside) continue;
        this.applyDamage({ attackerId: zone.owner, targetId: target.id, amount: zone.damage });
        if (zone.once) zone.once.add(target.id);
        this.events.push({ tick: this.tick, type: 'zone_hit', zoneId: zone.id, attackerId: zone.owner, targetId: target.id, label: zone.label });
      }
      this.events.push({ tick: this.tick, type: 'zone_trigger', zoneId: zone.id, owner: zone.owner });
      this.zones.splice(i, 1);
    }
  }

  attackRoot2Triangle(fighter) {
    const full = fighter.squared > 0;
    if (full) fighter.squared--;
    this.triangles.push({
      id: ++this.triangleSeq, owner: fighter.id,
      x: fighter.x, y: fighter.y, z: fighter.z,
      angle: fighter.face, distance: 0.8, full, hit: []
    });
  }

  updateTriangles(dt) {
    for (let i = this.triangles.length - 1; i >= 0; i--) {
      const triangle = this.triangles[i];
      triangle.distance += 17 * dt;
      const nx = Math.sin(triangle.angle), nz = Math.cos(triangle.angle);
      const px = triangle.x + nx * triangle.distance;
      const pz = triangle.z + nz * triangle.distance;
      for (const target of this.fighters.values()) {
        if (target.id === triangle.owner || !target.alive || triangle.hit.includes(target.id) ||
            Math.abs(target.y - triangle.y) > 2.2) continue;
        const dx = target.x - px, dz = target.z - pz;
        const along = dx * nx + dz * nz;
        const across = Math.abs(dx * nz - dz * nx);
        const wide = triangle.full ? Math.min(-along, 4.4 + along) : -along;
        if (along > 0.7 || along < -(triangle.full ? 4.4 : 2.2) - 0.5 ||
            across > Math.max(0, wide) + 0.7) continue;
        triangle.hit.push(target.id);
        const tip = across < 0.55;
        const rawDamage = (tip ? 28 * Math.SQRT2 : 28) * (triangle.full ? 1.25 : 1);
        this.applyDamage({ attackerId: triangle.owner, targetId: target.id, amount: rawDamage });
        this.events.push({ tick: this.tick, type: 'triangle_hit', triangleId: triangle.id, attackerId: triangle.owner, targetId: target.id, tip, full: triangle.full });
      }
      if (triangle.distance > 11 || solidAt(px, triangle.y + 1, pz, triangle.owner, this.blocks, this.walls)) {
        this.triangles.splice(i, 1);
      }
    }
  }

  updateProjectiles(dt) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const projectile = this.projectiles[i];
      if (projectile.type === 'sprout') projectile.speed = Math.min(projectile.maxSpeed, projectile.speed + 18 * dt);
      let remaining = projectile.speed * dt;
      let done = false;
      while (remaining > 0 && !done) {
        const step = Math.min(0.3, remaining);
        remaining -= step;
        const oldDistance = projectile.distance;
        const oldX = projectile.x + Math.sin(projectile.angle) * oldDistance;
        const oldZ = projectile.z + Math.cos(projectile.angle) * oldDistance;
        projectile.distance += step;
        projectile.totalDistance = (projectile.totalDistance ?? oldDistance) + step;
        const x = projectile.x + Math.sin(projectile.angle) * projectile.distance;
        const z = projectile.z + Math.cos(projectile.angle) * projectile.distance;
        if (solidAt(x, projectile.y + 1, z, projectile.owner, this.blocks, this.walls)) {
          if (projectile.type === 'spear' && projectile.bounce > 0) {
            projectile.bounce--;
            const sideX = solidAt(x, projectile.y + 1, oldZ, projectile.owner, this.blocks, this.walls) &&
              !solidAt(oldX, projectile.y + 1, z, projectile.owner, this.blocks, this.walls);
            projectile.angle = sideX ? -projectile.angle : Math.PI - projectile.angle;
            projectile.x = oldX; projectile.z = oldZ; projectile.distance = 0; projectile.hit = [];
            continue;
          }
          done = true; break;
        }
        for (const target of this.fighters.values()) {
          if (target.id === projectile.owner || !target.alive || target.shield > 0 ||
              (projectile.hit && projectile.hit.includes(target.id)) ||
              Math.abs(target.y - projectile.y) > 2.2 ||
              Math.hypot(target.x - x, target.z - z) > projectile.width) continue;
          const owner = this.fighters.get(projectile.owner);
          if (owner && projectile.type === 'infect') {
            target.sick = { ownerId: owner.id, n: 0, t: 0.3, child: false };
            this.events.push({ tick: this.tick, type: 'infection', projectileId: projectile.id, attackerId: owner.id, targetId: target.id });
            done = true; break;
          } else if (owner && projectile.type === 'sprout') {
            const travel = Math.max(0, projectile.totalDistance - 0.6);
            const rawDamage = Math.min(26, 5 + travel * 2.15);
            this.applyDamage({ attackerId: owner.id, targetId: target.id, amount: rawDamage, origin: { x: projectile.x, y: projectile.y + 1, z: projectile.z } });
            this.events.push({ tick: this.tick, type: 'sprout_hit', projectileId: projectile.id, attackerId: owner.id, targetId: target.id, distance: travel, damage: rawDamage });
            done = true; break;
          } else if (owner && projectile.type === 'spear') {
            projectile.hit.push(target.id);
            this.applyDamage({ attackerId: owner.id, targetId: target.id, amount: 13 });
            this.events.push({ tick: this.tick, type: 'spear_hit', projectileId: projectile.id, attackerId: owner.id, targetId: target.id });
          } else if (owner) {
            if (owner.lockId !== target.id && owner.keep <= 0) owner.x_ = 0;
            owner.lockId = target.id;
            owner.lockT = 0.65;
            const rawDamage = 2 * Math.exp(0.28 * owner.x_);
            this.applyDamage({
              attackerId: owner.id, targetId: target.id, amount: rawDamage,
              origin: { x: projectile.x, y: projectile.y + 1, z: projectile.z }
            });
            owner.x_ = Math.min(8, owner.x_ + 1);
            this.events.push({ tick: this.tick, type: 'projectile_hit', projectileId: projectile.id, attackerId: owner.id, targetId: target.id, combo: owner.x_ });
            done = true; break;
          }
        }
        if (projectile.totalDistance >= projectile.maxDistance) done = true;
      }
      if (done) this.projectiles.splice(i, 1);
    }
  }

  attackSinWhip(fighter) {
    const crest = Math.abs(Math.sin(2 * this.elapsed)) > 0.9;
    this.whips.push({ id: ++this.whipSeq, owner: fighter.id, x: fighter.x, y: fighter.y, z: fighter.z,
      angle: fighter.face, t: 0, duration: 0.3, crest });
    this.events.push({ tick: this.tick, type: 'whip_windup', whipId: this.whipSeq, owner: fighter.id, crest });
  }

  updateWhips(dt) {
    for (let i = this.whips.length - 1; i >= 0; i--) {
      const whip = this.whips[i];
      whip.t += dt;
      if (whip.t < whip.duration) continue;
      const nx = Math.sin(whip.angle), nz = Math.cos(whip.angle);
      const owner = this.fighters.get(whip.owner);
      if (owner) {
        const path = [];
        let previous = { x: whip.x, y: whip.y + 1, z: whip.z };
        for (let distance = 0.6; distance <= 8; distance += 0.2) {
          const offset = Math.sin(distance * 1.8) * 0.9 * Math.min(1, distance / 2);
          const point = {
            x: whip.x + nx * distance + nz * offset,
            y: whip.y + 1,
            z: whip.z + nz * distance - nx * offset
          };
          if (solidAt(point.x, point.y, point.z, whip.owner, this.blocks, this.walls) ||
              segmentBlockedByAnyBarrier(previous, point, this.walls, whip.owner)) break;
          path.push({ x: point.x, z: point.z, distance });
          previous = point;
        }
        const candidates = [];
        for (const target of this.fighters.values()) {
          if (target.id === whip.owner || !target.alive || target.shield > 0 || Math.abs(target.y - whip.y) > 2.2) continue;
          let closest = Infinity, along = Infinity;
          for (const point of path) {
            const d = Math.hypot(target.x - point.x, target.z - point.z);
            if (d < closest) { closest = d; along = point.distance; }
          }
          if (closest <= 0.55) candidates.push({ target, along });
        }
        candidates.sort((a, b) => a.along - b.along);
        const first = candidates[0];
        if (first) {
          this.applyDamage({ attackerId: owner.id, targetId: first.target.id, amount: whip.crest ? 25 : 13,
            origin: { x: whip.x, y: whip.y + 1, z: whip.z } });
          this.events.push({ tick: this.tick, type: 'whip_hit', whipId: whip.id, attackerId: owner.id, targetId: first.target.id, crest: whip.crest });
        }
      }
      this.events.push({ tick: this.tick, type: 'whip_end', whipId: whip.id, owner: whip.owner });
      this.whips.splice(i, 1);
    }
  }

  attackInversePull(fighter) {
    const nx = Math.sin(fighter.face), nz = Math.cos(fighter.face);
    const maxDistance = 11, width = 1.05, step = 0.3;
    for (let distance = 0.6; distance <= maxDistance; distance += step) {
      const x = fighter.x + nx * distance, z = fighter.z + nz * distance;
      if (solidAt(x, fighter.y + 1, z, fighter.id, this.blocks, this.walls)) return false;
      for (const target of this.fighters.values()) {
        if (target === fighter || !target.alive || target.shield > 0 ||
            Math.abs(target.y - fighter.y) > 2.2 ||
            Math.hypot(target.x - x, target.z - z) > width) continue;
        const actualDistance = Math.max(1, Math.hypot(target.x - fighter.x, target.z - fighter.z));
        const rawDamage = Math.max(7, Math.min(28, 70 / actualDistance));
        const hit = this.applyDamage({
          attackerId: fighter.id, targetId: target.id, amount: rawDamage,
          origin: { x: fighter.x, y: fighter.y + 1, z: fighter.z }
        });
        if (hit && target.alive) {
          const pullDistance = Math.min(2.2, Math.max(0, actualDistance - 1.6));
          const pullX = target.x - (target.x - fighter.x) / actualDistance * pullDistance;
          const pullZ = target.z - (target.z - fighter.z) / actualDistance * pullDistance;
          if (!blocked(pullX, pullZ, target.y, 0.55, this.blocks, this.walls)) {
            target.x = pullX; target.z = pullZ;
          }
        }
        this.events.push({ tick: this.tick, type: 'pull_hit', attackerId: fighter.id, targetId: target.id, distance: actualDistance });
        return true;
      }
    }
    return false;
  }

  executeAction(fighter, action) {
    if (action.type === 'jump') return;
    if (action.type === 'attack') {
      if (fighter.kind === 'root2') this.attackRoot2Triangle(fighter);
      if (fighter.kind === 'sq') this.attackSquares(fighter);
      if (fighter.kind === 'tan') {
        this.attackPillars(fighter, fighter.face, 0.33);
        if (fighter.echo > 0) this.attackPillars(fighter, fighter.face, 1.05);
      }
      if (fighter.kind === 'inv') this.attackInversePull(fighter);
      if (fighter.kind === 'abs') {
        for (const side of [-1, 1]) this.projectiles.push({
          id: ++this.projectileSeq, type: 'spear', owner: fighter.id,
          x: fighter.x, y: fighter.y, z: fighter.z, angle: fighter.face + side * 0.09,
          distance: 0.6, totalDistance: 0.6, maxDistance: 14, speed: 24, width: 0.95, bounce: 2, hit: []
        });
      }
      if (fighter.kind === 'sin') this.attackSinWhip(fighter);
      if (fighter.kind === 'exp' && fighter.surge <= 0 && fighter.overheat <= 0) this.projectiles.push({
        id: ++this.projectileSeq, type: 'sprout', owner: fighter.id, x: fighter.x, y: fighter.y, z: fighter.z,
        angle: fighter.face, distance: 0.6, totalDistance: 0.6, maxDistance: 10, speed: 5, maxSpeed: 14, width: 0.72
      });
      return;
    }
    if (action.type === 'skillQ') {
      if (fighter.kind === 'inv') {
        const point = this.reachablePoint(fighter, 11);
        if (point) {
          fighter.x = point.x; fighter.y = point.y; fighter.z = point.z; fighter.vy = 0;
          this.events.push({ tick: this.tick, type: 'teleport', playerId: fighter.id, x: point.x, y: point.y, z: point.z });
        }
      } else if (fighter.kind === 'root2') {
        const dx = fighter.input.aimX - fighter.x, dz = fighter.input.aimZ - fighter.z;
        const length = Math.hypot(dx, dz) || 1, distance = Math.min(length, 10);
        const x = Math.max(-ARENA_HALF_SIZE + 0.5, Math.min(ARENA_HALF_SIZE - 0.5, fighter.x + dx / length * distance));
        const z = Math.max(-ARENA_HALF_SIZE + 0.5, Math.min(ARENA_HALF_SIZE - 0.5, fighter.z + dz / length * distance));
        const y = groundAt(x, z, 0.1, 20, this.blocks);
        this.cages.push({ id: ++this.cageSeq, owner: fighter.id, x, y, z, radius: 2.55, t: 0 });
      } else if (fighter.kind === 'sin') {
        for (let i = 0; i < 3; i++) this.rings.push({ id: ++this.ringSeq, owner: fighter.id, x: fighter.x, y: fighter.y + 0.4, z: fighter.z, t: -i * 0.3, hit: [], angle: fighter.face, arc: 0.38 });
      } else if (fighter.kind === 'sq') {
        const point = this.reachablePoint(fighter, 13) || { x: fighter.x, y: fighter.y, z: fighter.z };
        fighter.leap = { x0: fighter.x, y0: fighter.y, z0: fighter.z, x1: point.x, y1: point.y, z1: point.z, t: 0, T: 0.8 };
      } else if (fighter.kind === 'exp') {
        const point = this.reachablePointBeforeBarrier(fighter, 10);
        if (point) this.fields.push({ id: ++this.fieldSeq, owner: fighter.id,
          x: point.x, y: point.y, z: point.z, t: 0, duration: 3,
          nextTick: 0.8, tickIndex: 0, startRadius: 0.9, maxRadius: 3 });
      } else if (fighter.kind === 'tan') {
        const once = new Set();
        for (const spread of [-0.4, 0, 0.4]) this.attackPillars(fighter, fighter.face + spread, 0.5, once);
      } else if (fighter.kind === 'abs') {
        fighter.absorb = 1.5;
        this.events.push({ tick: this.tick, type: 'status', playerId: fighter.id, status: 'absorb', duration: 1.5 });
      }
      return;
    }
    if (action.type === 'skillE') {
      if (fighter.kind === 'root2') fighter.squared = 2;
      if (fighter.kind === 'sin') { fighter.shield = Math.max(fighter.shield, 1.3); fighter.boost = 1.3; }
      if (fighter.kind === 'sq') fighter.guard = 2.5;
      if (fighter.kind === 'exp') { fighter.surge = 1.6; fighter.overheat = 3.0; fighter.keep = 0; }
      if (fighter.kind === 'tan') fighter.echo = 4;
      if (fighter.kind === 'abs') fighter.dash = { t: 0, a: fighter.face + 0.7, b: fighter.face - 0.7, dur: 0.34, speed: 26, damage: 16, hit: [] };
      if (fighter.kind === 'inv') {
        const nx = Math.sin(fighter.face), nz = Math.cos(fighter.face);
        this.addBarrier({
          ownerId: fighter.id,
          x: fighter.x + nx * 2.4, z: fighter.z + nz * 2.4,
          nx, nz, half: 3, height: 2.6, baseY: fighter.y, duration: 4
        });
      }
      this.events.push({ tick: this.tick, type: 'ability', playerId: fighter.id, ability: 'E', kind: fighter.kind });
    }
  }

  finish(winnerId = null) {
    if (this.status !== 'playing') return false;
    this.status = 'over';
    this.winnerId = winnerId;
    this.events.push({ tick: this.tick, type: 'match_end', winnerId });
    return true;
  }

  respawn(fighter) {
    let best = null, bestDistance = -1;
    const offset = this.seed % SPAWN_POINTS.length;
    for (let i = 0; i < SPAWN_POINTS.length; i++) {
      const [x, z] = SPAWN_POINTS[(i + offset) % SPAWN_POINTS.length];
      const y = groundAt(x, z, 0.55, 10, this.blocks);
      if (blocked(x, z, y, 0.55, this.blocks, this.walls)) continue;
      const distance = Math.min(99, ...[...this.fighters.values()]
        .filter(other => other !== fighter && other.alive)
        .map(other => Math.hypot(other.x - x, other.z - z)));
      if (distance > bestDistance) { bestDistance = distance; best = { x, y, z }; }
    }
    if (!best) best = { x: 0, y: groundAt(0, 0, 0.55, 10, this.blocks), z: 0 };
    Object.assign(fighter, {
      x: best.x, y: best.y, z: best.z, vx: 0, vy: 0, vz: 0,
      hp: fighter.maxHp, alive: true, shield: 1.5, respawnAt: null,
      guard: 0, absorb: 0, calm: 0, boost: 0, keep: 0, echo: 0, squared: 0, surge: 0, overheat: 0, leap: null, dash: null, x_: 0, lockId: null, lockT: 0, sick: null, series: 0, seriesT: 0, held: 0, face: Math.atan2(-best.x, -best.z),
      cooldowns: { attack: 0, skillQ: 0, skillE: 0 },
      previousButtons: { attack: false, skillQ: false, skillE: false, jump: false },
      pendingActions: []
    });
    fighter.input = { ...fighter.input, mx: 0, mz: 0, attack: false, skillQ: false, skillE: false, jump: false };
    fighter.lastInputAt = 0;
    this.events.push({ tick: this.tick, type: 'respawn', playerId: fighter.id });
  }

  timeUp() {
    const ranked = [...this.fighters.values()].filter(f => !f.bot)
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    const first = ranked[0], second = ranked[1];
    const winnerId = !first ? null :
      (second && first.kills === second.kills && first.deaths === second.deaths ? null : first.id);
    this.finish(winnerId);
  }

  step(dt = STEP_SECONDS, nowMs = 0) {
    if (this.status !== 'playing') return;
    if (!finite(dt, Number.EPSILON, STEP_SECONDS * 1.001)) throw new RangeError('Invalid simulation step');
    this.tick++;
    this.elapsed += dt;
    if (this.mode === 'time' && this.elapsed >= MATCH_SECONDS) { this.elapsed = MATCH_SECONDS; this.timeUp(); return; }
    const expiredWalls = this.walls.filter(wall => this.elapsed >= wall.expiresAt);
    this.walls = this.walls.filter(wall => this.elapsed < wall.expiresAt);
    for (const wall of expiredWalls) this.events.push({ tick: this.tick, type: 'barrier_remove', ownerId: wall.owner, expiresAt: wall.expiresAt });
    for (const fighter of this.fighters.values()) {
      if (!fighter.alive) {
        if (fighter.respawnAt !== null && this.elapsed + 1e-9 >= fighter.respawnAt) this.respawn(fighter);
        else continue;
        continue;
      }
      if (fighter.bot) continue;
      for (const key of ['shield', 'guard', 'absorb', 'boost', 'keep', 'echo', 'surge', 'overheat']) {
        if (fighter[key] > 0) fighter[key] = Math.max(0, fighter[key] - dt);
        if (fighter[key] < 1e-9) fighter[key] = 0;
      }
      if (fighter.calm > 0) fighter.calm = Math.max(0, fighter.calm - dt);
      else fighter.hp = Math.min(fighter.maxHp, fighter.hp + REGEN_PER_SECOND * dt);
      fighter.lockT = Math.max(0, fighter.lockT - dt);
      fighter.seriesT = Math.max(0, fighter.seriesT - dt);
      fighter.held = Math.max(0, fighter.held - dt);
      if (fighter.lockT <= 0 && fighter.keep <= 0) { fighter.x_ = 0; fighter.lockId = null; }
      if (fighter.sick) {
        const infection = fighter.sick;
        infection.t -= dt;
        if (infection.t <= 0) {
          infection.t = 0.7;
          const source = this.fighters.get(infection.ownerId);
          if (!source) fighter.sick = null;
          else {
            const rawDamage = 4 * (2 ** infection.n);
            this.applyDamage({ attackerId: source.id, targetId: fighter.id, amount: rawDamage });
            this.events.push({ tick: this.tick, type: 'infection_pulse', attackerId: source.id, targetId: fighter.id, pulse: infection.n + 1, damage: rawDamage });
            infection.n++;
            if (infection.n === 2 && !infection.child) {
              for (const other of this.fighters.values()) {
                if (other === fighter || !other.alive || other.sick ||
                    Math.hypot(other.x - fighter.x, other.z - fighter.z) >= 4) continue;
                other.sick = { ownerId: source.id, n: 0, t: 0.5, child: true };
                this.events.push({ tick: this.tick, type: 'infection_spread', attackerId: source.id, fromId: fighter.id, targetId: other.id });
              }
            }
            if (infection.n >= 3) fighter.sick = null;
          }
        }
        if (!fighter.alive) continue;
      }
      const input = fighter.input;
      // Stale input is fail-safe neutral: a backgrounded/disconnected client
      // cannot keep running or firing indefinitely.
      const stale = nowMs - fighter.lastInputAt > 500;
      const actions = [];
      if (stale) fighter.pendingActions.length = 0;
      else actions.push(...fighter.pendingActions.splice(0, 8));
      for (const key of ['attack', 'skillQ', 'skillE']) {
        fighter.cooldowns[key] = Math.max(0, fighter.cooldowns[key] - dt);
      }
      const legacyEdges = [];
      if (!stale && input.attack && !fighter.previousButtons.attack) legacyEdges.push({ type: 'attack', seq: input.seq });
      if (!stale && input.skillQ && !fighter.previousButtons.skillQ) legacyEdges.push({ type: 'skillQ', seq: input.seq });
      if (!stale && input.skillE && !fighter.previousButtons.skillE) legacyEdges.push({ type: 'skillE', seq: input.seq });
      if (!stale && input.jump && !fighter.previousButtons.jump) legacyEdges.push({ type: 'jump', seq: input.seq });
      actions.push(...legacyEdges);
      const acceptedActions = [];
      const rules = classRules(fighter.kind);
      const redSurgeRequested = fighter.kind === 'exp' && fighter.cooldowns.skillE <= 0 &&
        actions.some(action => action.type === 'skillE');
      for (const action of actions) {
        if ((fighter.dash || fighter.leap) && action.type !== 'jump') continue;
        if (action.type === 'attack') {
          if (fighter.cooldowns.attack > 0 || (fighter.kind === 'exp' &&
              (fighter.surge > 0 || fighter.overheat > 0 || redSurgeRequested))) continue;
          fighter.cooldowns.attack = fighter.kind === 'exp' ? 0.9 : fighter.kind === 'sin' ? 0.7 : rules.attackCooldown;
        } else if (action.type === 'skillQ') {
          if (fighter.cooldowns.skillQ > 0) continue;
          fighter.cooldowns.skillQ = rules.qCooldown;
        } else if (action.type === 'skillE') {
          if (fighter.cooldowns.skillE > 0) continue;
          fighter.cooldowns.skillE = rules.eCooldown;
        }
        acceptedActions.push(action);
      }
      const mx = stale ? 0 : input.mx;
      const mz = stale ? 0 : input.mz;
      const dx = input.aimX - fighter.x, dz = input.aimZ - fighter.z;
      if (!stale && (Math.abs(dx) + Math.abs(dz) > 1e-6)) fighter.face = Math.atan2(dx, dz);
      for (const action of acceptedActions) this.executeAction(fighter, action);
      const jumpWish = acceptedActions.some(action => action.type === 'jump');
      if (fighter.leap) {
        const leap = stepLeap(fighter.leap, dt);
        Object.assign(fighter, { x: leap.x, y: leap.y, z: leap.z, vy: 0 });
        fighter.leap.t = leap.t;
        if (leap.done) {
          fighter.leap = null;
          for (const target of this.fighters.values()) {
            if (target === fighter || !target.alive) continue;
            const distance = Math.hypot(target.x - fighter.x, target.y + 0.9 - fighter.y, target.z - fighter.z);
            if (distance < 4) this.applyDamage({
              attackerId: fighter.id, targetId: target.id,
              amount: 25 * (1 - (distance / 4) ** 2),
              origin: { x: fighter.x, y: fighter.y + 1, z: fighter.z }
            });
          }
          this.events.push({ tick: this.tick, type: 'leap_land', playerId: fighter.id, x: fighter.x, y: fighter.y, z: fighter.z });
        }
      } else {
        let moveX = mx, moveZ = mz;
        let speed = PLAYER_SPEED * (fighter.boost > 0 ? 1.45 : 1) * (fighter.guard > 0 ? 0.7 : 1) * (fighter.held > 0 ? 0.15 : 1);
        if (fighter.kind === 'exp') speed *= fighter.surge > 0 ? 1.5 : fighter.overheat > 1.4 ? 1 : fighter.overheat > 0 ? 0.6 : 1;
        if (fighter.dash) {
          const dash = fighter.dash;
          dash.t += dt;
          const angle = dash.t < dash.dur / 2 ? dash.a : dash.b;
          moveX = Math.sin(angle); moveZ = Math.cos(angle); speed = dash.speed;
          for (const target of this.fighters.values()) {
            if (target === fighter || !target.alive || dash.hit.includes(target.id)) continue;
            if (Math.hypot(target.x - fighter.x, target.z - fighter.z) < 1.8 && Math.abs(target.y - fighter.y) < 2) {
              dash.hit.push(target.id);
              this.applyDamage({ attackerId: fighter.id, targetId: target.id, amount: dash.damage,
                origin: { x: fighter.x, y: fighter.y + 1, z: fighter.z } });
            }
          }
          if (dash.t > dash.dur) fighter.dash = null;
        }
        const movement = stepGroundMovement(fighter, {
          mx: moveX, mz: moveZ, speed, jumpWish: !stale && jumpWish
        }, {
          blocked: (x, z, y, radius) => blocked(x, z, y, radius, this.blocks, this.walls),
          groundAt: (x, z, radius, y) => groundAt(x, z, radius, y, this.blocks)
        }, dt, { arenaLimit: ARENA_HALF_SIZE });
        Object.assign(fighter, movement);
      }
      for (const action of acceptedActions) {
        this.events.push({ tick: this.tick, playerId: fighter.id,
          ...(action.seq === undefined ? {} : { actionSeq: action.seq }), action: action.type });
      }
      fighter.previousButtons = { attack: input.attack, skillQ: input.skillQ, skillE: input.skillE, jump: input.jump };
    }
    this.updateProjectiles(dt);
    this.updateTriangles(dt);
    this.updateZones(dt);
    this.updateCages(dt);
    this.updateRings(dt);
    this.updateWhips(dt);
    this.updateFields(dt);
    if (this.events.length > 256) this.events.splice(0, this.events.length - 256);
  }

  snapshot() {
    this.snapshotVersion++;
    return {
      roomId: this.id, tick: this.tick, version: this.snapshotVersion,
      status: this.status, elapsed: this.elapsed, timeLeft: Math.max(0, MATCH_SECONDS - this.elapsed), winnerId: this.winnerId,
      cages: this.cages.map(cage => ({ id: cage.id, owner: cage.owner, x: cage.x, y: cage.y, z: cage.z, radius: cage.radius, t: cage.t })),
      rings: this.rings.map(ring => ({ id: ring.id, owner: ring.owner, x: ring.x, y: ring.y, z: ring.z, t: ring.t, hit: ring.hit.slice(), angle: ring.angle, arc: ring.arc })),
      fields: this.fields.map(field => ({ id: field.id, owner: field.owner, x: field.x, y: field.y, z: field.z, t: field.t, duration: field.duration, radius: Math.min(field.maxRadius, field.startRadius + Math.max(0, field.t - 0.8) * 0.72) })),
      whips: this.whips.map(whip => ({ id: whip.id, owner: whip.owner, x: whip.x, y: whip.y, z: whip.z, angle: whip.angle, t: whip.t, duration: whip.duration, crest: whip.crest })),
      zones: this.zones.map(zone => ({ id: zone.id, owner: zone.owner, x: zone.x, y: zone.y, z: zone.z, r: zone.r, rot: zone.rot, square: zone.square, delay: zone.delay, t: zone.t, damage: zone.damage, label: zone.label, tall: zone.tall, once: zone.once ? [...zone.once] : null })),
      triangles: this.triangles.map(triangle => ({ id: triangle.id, owner: triangle.owner, x: triangle.x, y: triangle.y, z: triangle.z, angle: triangle.angle, distance: triangle.distance, full: triangle.full })),
      projectiles: this.projectiles.map(projectile => ({ id: projectile.id, type: projectile.type, owner: projectile.owner, x: projectile.x, y: projectile.y, z: projectile.z, angle: projectile.angle, distance: projectile.distance, totalDistance: projectile.totalDistance ?? projectile.distance, maxDistance: projectile.maxDistance, bounce: projectile.bounce ?? 0 })),
      walls: this.walls.map(wall => ({ owner: wall.owner, x: wall.x, z: wall.z, nx: wall.nx, nz: wall.nz, half: wall.half, h: wall.h, baseY: wall.baseY, expiresAt: wall.expiresAt })),
      fighters: [...this.fighters.values()].map(f => ({
        id: f.id, name: f.name, kind: f.kind, bot: f.bot,
        x: f.x, y: f.y, z: f.z, face: f.face, hp: f.hp,
        alive: f.alive, kills: f.kills, deaths: f.deaths, shield: f.shield,
        guard: f.guard, absorb: f.absorb, boost: f.boost, keep: f.keep, echo: f.echo, squared: f.squared, surge: f.surge, overheat: f.overheat, sick: f.sick ? { ownerId: f.sick.ownerId, n: f.sick.n, t: f.sick.t, child: f.sick.child } : null,
        leap: f.leap ? { t: f.leap.t, T: f.leap.T } : null, dash: f.dash ? { t: f.dash.t, dur: f.dash.dur } : null,
        respawnIn: f.alive || f.respawnAt === null ? 0 : Math.max(0, f.respawnAt - this.elapsed),
        inputAck: f.input.seq, actionAck: f.lastActionSeq,
        series: f.series, seriesT: f.seriesT, held: f.held,
        cooldowns: { attack: f.cooldowns.attack, skillQ: f.cooldowns.skillQ, skillE: f.cooldowns.skillE }
      })),
      events: this.events.slice()
    };
  }
}

class FixedStepRunner {
  constructor({ rooms = new Map(), maxCatchUpTicks = MAX_CATCH_UP_TICKS } = {}) {
    if (!(rooms instanceof Map)) throw new TypeError('rooms must be a Map');
    if (!Number.isInteger(maxCatchUpTicks) || maxCatchUpTicks < 1 || maxCatchUpTicks > 30) throw new RangeError('maxCatchUpTicks must be 1..30');
    this.rooms = rooms;
    this.stepSeconds = STEP_SECONDS;
    this.maxCatchUpTicks = maxCatchUpTicks;
    this.accumulator = 0;
    this.droppedSeconds = 0;
  }

  advance(frameSeconds, nowMs = 0) {
    if (!finite(frameSeconds, 0, 10)) throw new RangeError('Invalid frame duration');
    const acceptedFrame = Math.min(frameSeconds, MAX_FRAME_SECONDS);
    this.droppedSeconds += frameSeconds - acceptedFrame;
    this.accumulator += acceptedFrame;
    let steps = 0;
    while (this.accumulator >= this.stepSeconds && steps < this.maxCatchUpTicks) {
      for (const room of this.rooms.values()) room.step(this.stepSeconds, nowMs);
      this.accumulator -= this.stepSeconds;
      steps++;
    }
    if (this.accumulator >= this.stepSeconds) {
      const retained = this.accumulator % this.stepSeconds;
      this.droppedSeconds += this.accumulator - retained;
      this.accumulator = retained;
    }
    return steps;
  }
}

module.exports = {
  TICK_RATE, STEP_SECONDS, MAX_HUMAN_PLAYERS, MAX_BOTS,
  validateInput, MatchRoom, FixedStepRunner
};
