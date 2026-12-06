'use strict';

const assert = require('node:assert/strict');
const { createFighterState, applyDamage } = require('../server/arena-lifecycle');
const {
  createMatchState, simulateMatchTick, serializeMatchState, recordCombatEvent
} = require('../server/arena-match');

const descriptor = { hp: 100, m: 1, speed: 1 };
const player = createFighterState({ id: 'player-1', kind: 'exp', team: 1, descriptor });
const bot = createFighterState({ id: 'bot-1', kind: 'sin', team: 2, bot: true, descriptor });
const state = createMatchState({
  fighters: [player, bot],
  botInput: () => ({ mx: 0, mz: 1, aiming: false, jump: false })
});

const startX = player.x;
const startZ = bot.z;
simulateMatchTick(state, new Map([
  ['player-1', { mx: 1, mz: 0, aiming: false, jump: false }]
]), 1 / 60, 1);
assert.ok(player.x > startX, 'server match tick applies participant movement');
assert.ok(bot.z > startZ, 'bot input is produced on the server');
assert.equal(state.tick, 1);
assert.equal(state.elapsed, 1 / 60);

const snapshot = serializeMatchState(state);
assert.equal(snapshot.fighters.length, 2);
assert.equal(snapshot.fighters[0].id, 'player-1');
assert.equal(snapshot.fighters[0].maxHp, 100);
assert.equal('d' in snapshot.fighters[0], false,
  'snapshot does not expose mutable class descriptor objects');

player.alive = false;
player.dead = 0.01;
const beforeRespawnX = player.x;
simulateMatchTick(state, new Map(), 1 / 60, 2);
assert.equal(player.alive, true, 'dead player respawns when server timer expires');
assert.notEqual(player.x, beforeRespawnX, 'respawn selects a new valid spawn point');
assert.equal(player.vx, 0, 'respawn tick does not also apply stale movement');

assert.throws(() => createMatchState({ fighters: [player, { ...player }] }), TypeError,
  'duplicate fighter ids are rejected');
assert.throws(() => simulateMatchTick(state, new Map(), 0.2, 3), RangeError);
state.finished = true;
const tick = state.tick;
simulateMatchTick(state, new Map(), 1 / 60, 4);
assert.equal(state.tick, tick, 'finished match no longer advances');

const scoringWinner = createFighterState({ id: 'scoring-winner', team: 1, descriptor });
const scoringLoser = createFighterState({ id: 'scoring-loser', team: 2, descriptor });
scoringLoser.shield = 0;
scoringLoser.hp = 1;
const scoring = createMatchState({ fighters: [scoringWinner, scoringLoser], goal: 1 });
applyDamage(scoringLoser, 10, scoringWinner);
simulateMatchTick(scoring, new Map(), 1 / 60, 1);
assert.equal(scoring.finished, true, 'frag goal ends the server match');
assert.equal(scoring.winnerId, 'scoring-winner');

const coopWinner = createFighterState({ id: 'coop-winner', team: 1, descriptor });
coopWinner.kills = 2;
const coopLoser = createFighterState({ id: 'coop-loser', team: 2, descriptor });
const coopMatch = createMatchState({ fighters: [coopWinner, coopLoser], coop: true, goal: 1 });
simulateMatchTick(coopMatch, new Map(), 1 / 60, 1);
assert.equal(coopMatch.finished, true);
assert.equal(coopMatch.winnerTeam, 1, 'co-op frag goal counts team kills');

const timeA = createFighterState({ id: 'time-a', team: 1, descriptor });
const timeB = createFighterState({ id: 'time-b', team: 2, descriptor });
timeA.kills = timeB.kills = 3;
timeA.deaths = timeB.deaths = 1;
const timed = createMatchState({ fighters: [timeA, timeB], mode: 'time', timeLimit: 1 });
timed.elapsed = 1 - 1 / 60;
simulateMatchTick(timed, new Map(), 1 / 60, 1);
assert.equal(timed.finished, true, 'time limit ends the server match');
assert.equal(timed.draw, true, 'equal kills and deaths produce a draw');

const coopTimeA = createFighterState({ id: 'coop-time-a', team: 1, descriptor });
const coopTimeB = createFighterState({ id: 'coop-time-b', team: 2, descriptor });
coopTimeA.kills = 4;
coopTimeB.kills = 2;
const coopTimed = createMatchState({ fighters: [coopTimeA, coopTimeB], coop: true, mode: 'time', timeLimit: 1 });
coopTimed.elapsed = 1 - 1 / 60;
simulateMatchTick(coopTimed, new Map(), 1 / 60, 1);
assert.equal(coopTimed.winnerTeam, 1, 'co-op timed match compares team totals');


{
  const f = createFighterState({ id: 'snapshot-status', kind: 'sq', team: 1, descriptor });
  Object.assign(f, { guard: 1, absorb: 2, boost: 3, keep: 4, held: 0.5,
    squared: 6, series: 2, seriesT: 0.7, x_: 0.4, surge: 1, overheat: 2 });
  const s = serializeMatchState(createMatchState({ fighters: [f] })).fighters[0];
  for (const key of ['guard','absorb','boost','keep','held','squared','series','seriesT','x_','surge','overheat']) {
    assert.equal(s[key], f[key], 'snapshot exposes ' + key + ' for client visuals');
  }
  assert.equal(s.specialMove, false, 'ordinary movement is eligible for client prediction');
  f.leap = { t: 0.1, T: 0.5 };
  assert.equal(serializeMatchState(createMatchState({ fighters: [f] })).fighters[0].specialMove, true,
    'leap is flagged so the client does not predict a server-driven special move');
  f.leap = null; f.dash = { t: 0.1, dur: 0.5 };
  assert.equal(serializeMatchState(createMatchState({ fighters: [f] })).fighters[0].specialMove, true,
    'dash is flagged so the client does not predict a server-driven special move');
}

{
  const distance = difficulty => {
    const b = createFighterState({ id: 'difficulty-' + difficulty, kind: 'sin',
      team: 2, bot: true, descriptor });
    const match = createMatchState({
      fighters: [b], difficulty,
      botInput: () => ({ mx: 1, mz: 0, aiming: false, fire: false })
    });
    assert.equal(b.difficulty, difficulty);
    for (let tick = 1; tick <= 30; tick++) simulateMatchTick(match, new Map(), 1 / 60, tick);
    return b.x;
  };
  const easy = distance(0), medium = distance(1), hard = distance(2);
  assert.ok(easy < medium && medium < hard, 'bot speed respects easy/medium/hard: ' + [easy, medium, hard]);
  assert.ok(Math.abs(easy / medium - 5 / 6) < 0.03, 'easy movement uses the easy speed multiplier');
}

{
  const f = createFighterState({ id: 'event-buffer', kind: 'exp', team: 1, descriptor });
  const match = createMatchState({ fighters: [f] });
  for (let i = 0; i < 700; i++) recordCombatEvent(match, 'a', f, { x: i, y: 0, z: 0 });
  const snapshot = serializeMatchState(match);
  assert.equal(snapshot.events.length, 512, 'combat replay window retains the latest 512 events');
  assert.equal(snapshot.events[0].seq, 189, 'old events are discarded without resetting sequence numbers');
  assert.equal(snapshot.events.at(-1).seq, 700, 'latest combat event remains available to delayed clients');
}

console.log('PASS: server match ticks, bots, snapshots, event replay window, respawn, difficulty and match outcomes');
