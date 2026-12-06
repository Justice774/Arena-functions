'use strict';

const assert = require('node:assert/strict');
const { createArena } = require('../server/arena-simulation');
const { createFighterState } = require('../server/arena-lifecycle');
const { createBotContext, thinkBot, findPath } = require('../server/arena-bots');
const { createMatchState, simulateMatchTick } = require('../server/arena-match');

const descriptor = { hp: 100, m: 0.93, range: 7, max: 9, rate: 0.9, delay: 0, q: ['Q', 9], e: ['E', 11] };
const arena = createArena({ blocks: [], walls: [] });
const context = createBotContext(arena);
assert.equal(context.navHeights.length, 48 * 48, 'static navigation heights are precomputed once per arena');
const bot = createFighterState({ id: 'bot', kind: 'exp', team: 2, bot: true, descriptor });
const target = createFighterState({ id: 'target', kind: 'sin', team: 1, descriptor });
bot.x = -7; bot.z = -8;
target.x = -7; target.z = -3;
const input = thinkBot(bot, [bot, target], context, 2, 1 / 60, () => 0);
assert.equal(input.aiming, true);
assert.equal(input.fire, true, 'visible enemy inside attack range is attacked');
assert.equal(input.q, true, 'bot ability decisions are produced on the server');
assert.equal(input.e, false, 'red E respects its current health/range decision rule');
assert.ok(Number.isFinite(input.aim.x) && Number.isFinite(input.aim.z));
assert.ok(bot.ai, 'bot navigation/decision state is server-owned');
assert.ok(bot.ai.targetScan > 0, 'bot target selection is cached between tactical scans');
assert.equal(bot.ai.targetId, 'target', 'bot retains its selected server-side target');
const replacementTarget = createFighterState({ id: 'replacement-target', kind: 'sin', team: 1, descriptor });
replacementTarget.x = -6;
replacementTarget.z = -3;
target.alive = false;
thinkBot(bot, [bot, target, replacementTarget], context, 2, 1 / 60, () => 0);
assert.equal(bot.ai.targetId, 'replacement-target', 'bot immediately retargets when its current target dies');

const emptyBot = createFighterState({ id: 'empty-bot', kind: 'exp', team: 2, bot: true, descriptor });
const idle = thinkBot(emptyBot, [emptyBot], context, 1, 1 / 60, () => 0.5);
assert.equal(idle.fire, false);
assert.equal(idle.mx, 0);
assert.ok(emptyBot.ai.targetScan > 0, 'empty bot caches the absence of an enemy instead of rescanning every frame');

const obstacleArena = createArena({
  blocks: [{ x0: -8, x1: -6, z0: -5, z1: -4, h: 3 }],
  walls: []
});
const obstacleContext = createBotContext(obstacleArena);
const pathBot = createFighterState({ id: 'path-bot', kind: 'exp', team: 2, bot: true, descriptor });
const pathTarget = createFighterState({ id: 'path-target', kind: 'sin', team: 1, descriptor });
pathBot.x = -7; pathBot.z = -8;
pathTarget.x = -7; pathTarget.z = -2;
assert.equal(obstacleArena.geometry.sees(pathBot, pathTarget), false);
const path = findPath(pathBot, pathTarget, obstacleContext);
assert.ok(path.length > 0, 'server pathfinder routes around an obstructing wall');

const matchBot = createFighterState({ id: 'match-bot', kind: 'exp', team: 2, bot: true, descriptor });
const matchTarget = createFighterState({ id: 'match-target', kind: 'sin', team: 1, descriptor });
matchBot.x = -7; matchBot.z = -8;
matchTarget.x = -7; matchTarget.z = -3;
const match = createMatchState({ fighters: [matchBot, matchTarget], arena, random: () => 0 });
simulateMatchTick(match, new Map(), 1 / 60, 1);
assert.ok(matchBot.ai, 'match initializes bot AI without a client callback');
assert.ok(match.effects.length > 0, 'server bot can initiate a basic attack through the match tick');
// A retained target should require only the current LOS check on the next
// simulation tick, not another full enemy-selection scan.
let losCalls = 0;
const countedContext = createBotContext({
  walls: [],
  geometry: {
    groundAt: () => 0,
    sees: () => { losCalls++; return true; },
    blocked: () => false
  }
});
const countedBot = createFighterState({ id: 'counted-bot', kind: 'exp', team: 2, bot: true, descriptor });
const countedTarget = createFighterState({ id: 'counted-target', kind: 'sin', team: 1, descriptor });
countedBot.x = -7; countedBot.z = -8;
countedTarget.x = -7; countedTarget.z = -3;
thinkBot(countedBot, [countedBot, countedTarget], countedContext, 1, 1 / 60, () => 0);
const firstTickLosCalls = losCalls;
thinkBot(countedBot, [countedBot, countedTarget], countedContext, 1, 1 / 60, () => 0);
assert.equal(losCalls - firstTickLosCalls, 1,
  'cached target avoids rescanning every enemy while line of sight still refreshes each tick');

console.log('PASS: server bot targeting, navigation, decisions and match integration');
