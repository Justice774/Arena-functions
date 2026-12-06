'use strict';

const { createArena, stepMovement } = require('./arena-simulation');
const { stepLifecycle, applyDamage } = require('./arena-lifecycle');
const { startBasicAttack, startAbility, stepCombatEffects } = require('./arena-combat');
const { createBotContext, thinkBot } = require('./arena-bots');

function createMatchState(options = {}) {
  const fighters = Array.isArray(options.fighters) ? options.fighters : [];
  const ids = new Set();
  for (const fighter of fighters) {
    if (!fighter || typeof fighter.id !== 'string' || !fighter.id || ids.has(fighter.id)) {
      throw new TypeError('match fighters must have unique non-empty string ids');
    }
    ids.add(fighter.id);
  }
  const arena = options.arena || createArena();
  const difficulty = Math.max(0, Math.min(2,
    Math.floor(Number.isFinite(options.difficulty) ? options.difficulty : 1)));
  for (const fighter of fighters) {
    if (fighter.bot && !Number.isFinite(fighter.difficulty)) fighter.difficulty = difficulty;
  }
  const botContext = createBotContext(arena);
  const state = {
    arena,
    botContext,
    fighters,
    matchId: String(options.matchId || ''),
    effects: [],
    events: [],
    eventSeq: 0,
    elapsed: 0,
    tick: 0,
    mode: options.mode === 'time' ? 'time' : 'frags',
    coop: options.coop === true,
    winnerId: null,
    winnerTeam: null,
    draw: false,
    timeLimit: Number.isFinite(options.timeLimit) ? Math.max(0, options.timeLimit) : 300,
    goal: Number.isFinite(options.goal) ? Math.max(1, Math.floor(options.goal)) : 7,
    difficulty,
    random: typeof options.random === 'function' ? options.random : Math.random,
    botInput: typeof options.botInput === 'function' ? options.botInput : null,
    finished: false
  };
  state.recordDamage = (target, source, damage, killed) =>
    recordDamageEvent(state, target, source, damage, killed);
  if (!state.botInput) {
    state.botInput = (fighter, roster, elapsed, dt) =>
      thinkBot(fighter, roster, botContext, difficulty, dt, state.random);
  }
  return state;
}

function recordCombatEvent(state, type, fighter, aim, previous = {}) {
  const point = aim && Number.isFinite(aim.x) && Number.isFinite(aim.y) && Number.isFinite(aim.z)
    ? { x: aim.x, y: aim.y, z: aim.z } : { x: fighter.x, y: fighter.y, z: fighter.z };
  state.events.push({
    seq: ++state.eventSeq, type, fighterId: fighter.id,
    face: fighter.face, aim: point,
    squared: Number.isFinite(previous.squared) ? previous.squared : fighter.squared,
    series: Number.isFinite(previous.series) ? previous.series : fighter.series,
    seriesT: Number.isFinite(previous.seriesT) ? previous.seriesT : fighter.seriesT,
    x_: Number.isFinite(previous.x_) ? previous.x_ : fighter.x_
  });
  // Keep a generous replay window so a temporarily stalled guest can catch up.
  // Event sequence numbers remain monotonic; clients discard events they already played.
  if (state.events.length > 512) state.events.splice(0, state.events.length - 512);
}

function recordDamageEvent(state, target, source, damage, killed) {
  state.events.push({
    seq: ++state.eventSeq, type: 'h',
    targetId: target.id,
    sourceId: source && source.id || null,
    damage: Math.max(1, Math.round(damage)),
    killed: killed === true
  });
  if (state.events.length > 512) state.events.splice(0, state.events.length - 512);
}

function readInput(inputs, id) {
  if (inputs instanceof Map) return inputs.get(id) || null;
  if (inputs && typeof inputs === 'object') return inputs[id] || null;
  return null;
}

function simulateMatchTick(state, inputs, dt, tick) {
  if (!state || !Array.isArray(state.fighters) || !state.arena) {
    throw new TypeError('valid server match state is required');
  }
  if (!Number.isFinite(dt) || dt <= 0 || dt > 0.1) {
    throw new RangeError('match dt must be in (0, 0.1]');
  }
  if (state.finished) return state;

  state.tick = Number.isSafeInteger(tick) && tick >= 0 ? tick : state.tick + 1;
  state.elapsed += dt;

  for (const fighter of state.fighters) {
    if (!fighter || !fighter.id) continue;
    if (!fighter.alive) {
      stepLifecycle(fighter, dt, {
        fighters: state.fighters, arena: state.arena
      });
      continue;
    }

    stepLifecycle(fighter, dt);
    const input = fighter.bot
      ? (state.botInput ? state.botInput(fighter, state.fighters, state.elapsed, dt, state) : null)
      : readInput(inputs, fighter.id);
    const controls = input || { mx: 0, mz: 0, aiming: false, jump: false, fire: false };
    if (controls.aiming && controls.aim) {
      fighter.face = Math.atan2(controls.aim.x - fighter.x, controls.aim.z - fighter.z);
    } else if (Math.hypot(controls.mx || 0, controls.mz || 0) > 0.1) {
      fighter.face = Math.atan2(controls.mx, controls.mz);
    }
    const wasLeaping = !!fighter.leap;
    if (controls.fire && !(fighter.kind === 'exp' && controls.e && fighter.cde <= 0)) {
      const previous = {
        squared: fighter.squared, series: fighter.series,
        seriesT: fighter.seriesT, x_: fighter.x_
      };
      if (startBasicAttack(fighter, controls.aim, state)) {
        recordCombatEvent(state, 'a', fighter, controls.aim, previous);
      }
    }
    if (controls.q && startAbility(fighter, 'q', controls.qAim || controls.aim, state)) {
      recordCombatEvent(state, 'q', fighter, controls.qAim || controls.aim);
    }
    if (controls.e && startAbility(fighter, 'e', controls.aim, state)) {
      recordCombatEvent(state, 'e', fighter, controls.aim);
    }
    if (fighter.dash) {
      for (const target of state.fighters) {
        if (target === fighter || !target.alive || target.team === fighter.team ||
            fighter.dash.hit.has(target)) continue;
        const dx = target.x - fighter.x, dz = target.z - fighter.z;
        if (dx * dx + dz * dz >= 3.24 || Math.abs(target.y - fighter.y) >= 2) continue;
        fighter.dash.hit.add(target);
        applyDamage(target, fighter.dash.dmg, fighter, {
          difficulty: state.difficulty,
          canHit: (_source, victim) => !state.arena.geometry.solidBlocksSegment(fighter, victim),
          onDamage: (victim, damage, killed, source) => state.recordDamage(victim, source, damage, killed)
        });
      }
    }
    stepMovement(fighter, controls, dt, state.arena);
    if (wasLeaping && !fighter.leap) {
      for (const target of state.fighters) {
        if (target === fighter || !target.alive || target.team === fighter.team) continue;
        const dx = target.x - fighter.x, dz = target.z - fighter.z;
        const dy = target.y - fighter.y + 0.4;
        const distanceSq = dx * dx + dy * dy + dz * dz;
        if (distanceSq >= 16) continue;
        applyDamage(target, 25 * (1 - distanceSq / 16), fighter, {
          difficulty: state.difficulty,
          canHit: (_source, victim) => !state.arena.geometry.solidBlocksSegment(fighter, victim),
          onDamage: (victim, damage, killed, source) => state.recordDamage(victim, source, damage, killed)
        });
      }
    }
  }

  stepCombatEffects(state, dt);
  updateMatchOutcome(state);
  return state;
}


function updateMatchOutcome(state) {
  if (state.finished) return;
  const fighters = state.fighters.filter(f => f && !f.gone);
  if (state.coop) {
    const teamKills = team => fighters.reduce((total, fighter) =>
      total + (fighter.team === team ? fighter.kills : 0), 0);
    if (state.mode === 'frags') {
      const first = teamKills(1), second = teamKills(2);
      if (first >= state.goal * 2 || second >= state.goal * 2) {
        state.finished = true;
        state.winnerTeam = first === second ? null : first > second ? 1 : 2;
        state.draw = state.winnerTeam === null;
      }
    } else if (state.elapsed >= state.timeLimit) {
      const first = teamKills(1), second = teamKills(2);
      state.finished = true;
      state.winnerTeam = first === second ? null : first > second ? 1 : 2;
      state.draw = state.winnerTeam === null;
    }
    return;
  }

  if (state.mode === 'frags') {
    const leaders = fighters.filter(f => f.kills >= state.goal)
      .sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    if (leaders.length) {
      state.finished = true;
      state.winnerId = leaders[0].id;
    }
  } else if (state.elapsed >= state.timeLimit) {
    const ranking = fighters.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths);
    state.finished = true;
    if (ranking.length > 1 && ranking[0].kills === ranking[1].kills &&
        ranking[0].deaths === ranking[1].deaths) {
      state.draw = true;
    } else {
      state.winnerId = ranking[0] ? ranking[0].id : null;
      state.draw = !ranking.length;
    }
  }
}

function serializeMatchState(state) {
  return {
    matchId: state.matchId,
    tick: state.tick,
    elapsed: state.elapsed,
    mode: state.mode,
    coop: state.coop,
    timeLimit: state.timeLimit,
    goal: state.goal,
    finished: state.finished,
    events: state.events,
    winnerId: state.winnerId,
    winnerTeam: state.winnerTeam,
    draw: state.draw,
    fighters: state.fighters.map(f => ({
      id: f.id, clientId: f.clientId || null, name: f.name || f.id,
      kind: f.kind, team: f.team, bot: f.bot,
      x: f.x, y: f.y, z: f.z, vx: f.vx, vy: f.vy, vz: f.vz,
      specialMove: !!(f.leap || f.dash),
      face: f.face, hp: f.hp, maxHp: f.maxHp, alive: f.alive,
      dead: f.dead, shield: f.shield, guard: f.guard, absorb: f.absorb,
      boost: f.boost, keep: f.keep, held: f.held, squared: f.squared,
      series: f.series, seriesT: f.seriesT, x_: f.x_, surge: f.surge, overheat: f.overheat,
      gone: !!f.gone, kills: f.kills, deaths: f.deaths,
      cd: f.cd, cdq: f.cdq, cde: f.cde
    }))
  };
}

module.exports = { createMatchState, simulateMatchTick, serializeMatchState, recordCombatEvent };
