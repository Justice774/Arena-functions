'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { MatchRoom, FixedStepRunner, validateInput, STEP_SECONDS } = require('../src/simulation');

const input = (seq, patch = {}) => ({
  seq, mx: 0, mz: 0, aimX: 0, aimZ: 10,
  attack: false, skillQ: false, skillE: false, jump: false, ...patch
});

test('accepts only bounded, sequenced client controls', () => {
  assert.equal(validateInput(input(1)), true);
  assert.equal(validateInput(input(1, { mx: 2 })), false);
  assert.equal(validateInput(input(1, { hp: 999 })), false);
  assert.equal(validateInput(input(1, { aimX: Infinity })), false);
  assert.equal(validateInput(input(1.5)), false);
});

test('room capacity is ten human players and bots have a separate cap', () => {
  const room = new MatchRoom({ id: 'room-1' });
  for (let i = 0; i < 10; i++) room.addPlayer({ id: 'p' + i, name: 'P' + i });
  assert.throws(() => room.addPlayer({ id: 'p10', name: 'P10' }), /full/i);
  for (let i = 0; i < 8; i++) room.addBot({ id: 'b' + i, name: 'Bot' + i });
  assert.throws(() => room.addBot({ id: 'b8', name: 'Bot8' }), /limit/i);
});

test('client cannot write position or health; server derives movement', () => {
  const room = new MatchRoom({ id: 'room-2' });
  const fighter = room.addPlayer({ id: 'p1', name: 'Player' });
  room.start();
  assert.equal(room.submitInput('p1', input(1, { mx: 1 }), 100), true);
  assert.equal(room.submitInput('p1', input(1, { mx: 0 }), 101), false);
  assert.equal(room.submitInput('p1', { ...input(2), x: 500, hp: 1 }, 102), false);
  room.step(STEP_SECONDS, 110);
  assert.ok(fighter.x > 0);
  assert.equal(fighter.hp, 120);
});

test('stale input becomes neutral after half a second', () => {
  const room = new MatchRoom({ id: 'room-3' });
  const fighter = room.addPlayer({ id: 'p1', name: 'Player' });
  room.start();
  room.submitInput('p1', input(1, { mx: 1 }), 100);
  room.step(STEP_SECONDS, 700);
  assert.equal(fighter.x, 0);
});

test('fixed-step runner advances all rooms with bounded catch-up', () => {
  const rooms = new Map();
  const a = new MatchRoom({ id: 'a' }), b = new MatchRoom({ id: 'b' });
  a.addPlayer({ id: 'a1' }); b.addPlayer({ id: 'b1' });
  a.start(); b.start(); rooms.set(a.id, a); rooms.set(b.id, b);
  const runner = new FixedStepRunner({ rooms, tickRate: 60, maxCatchUpTicks: 5 });
  assert.equal(runner.advance(0.25, 1000), 5);
  assert.equal(a.tick, 5);
  assert.equal(b.tick, 5);
  assert.ok(runner.droppedSeconds > 0);
});

test('server uses the original arena platform heights and starts fighters on the surface', () => {
  const room = new MatchRoom({ id: 'room-platform' });
  const fighter = room.addPlayer({ id: 'p1', name: 'Player', x: 0, z: 0 });
  assert.equal(fighter.y, 2.4);
  assert.equal(fighter.grounded, true);
});

test('a held jump input produces one jump edge instead of auto-bunny-hopping', () => {
  const room = new MatchRoom({ id: 'room-jump' });
  const fighter = room.addPlayer({ id: 'p1', name: 'Player', x: 8, z: 8 });
  room.start();
  room.submitInput('p1', input(1, { jump: true }), 100);
  room.step(STEP_SECONDS, 110);
  const firstVy = fighter.vy;
  room.step(STEP_SECONDS, 127);
  assert.ok(firstVy > 0);
  assert.equal(fighter.vy, firstVy - 24 * STEP_SECONDS);
});

test('server damage gate rejects hostile damage crossing a 1/x barrier', () => {
  const room = new MatchRoom({ id: 'room-wall-hit' });
  const attacker = room.addPlayer({ id: 'attacker', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', x: 2, z: 0 });
  room.start();
  target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3 });
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), false);
  assert.equal(target.hp, 120);
});

test('server damage gate lets the 1/x wall owner attack through their own barrier', () => {
  const room = new MatchRoom({ id: 'room-wall-owner' });
  const attacker = room.addPlayer({ id: 'attacker', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', x: 2, z: 0 });
  room.start();
  target.shield = 0;
  room.addBarrier({ ownerId: attacker.id, x: 0, z: 0, nx: 1, nz: 0, half: 3 });
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), true);
  assert.equal(target.hp, 107);
});

test('server removes barriers after their authoritative lifetime expires', () => {
  const room = new MatchRoom({ id: 'room-wall-expiry' });
  const owner = room.addPlayer({ id: 'owner' });
  room.start();
  room.addBarrier({ ownerId: owner.id, x: 5, z: 5, nx: 1, nz: 0, duration: 0.02 });
  room.step(STEP_SECONDS, 20);
  assert.equal(room.walls.length, 1);
  room.step(STEP_SECONDS, 40);
  assert.equal(room.walls.length, 0);
});

test('removing a player also removes barriers they own', () => {
  const room = new MatchRoom({ id: 'room-wall-owner-leave' });
  const owner = room.addPlayer({ id: 'owner' });
  room.addBarrier({ ownerId: owner.id, x: 5, z: 5, nx: 1, nz: 0 });
  assert.equal(room.walls.length, 1);
  assert.equal(room.removePlayer(owner.id), true);
  assert.equal(room.walls.length, 0);
});

test('snapshots publish active barrier geometry and expiry', () => {
  const room = new MatchRoom({ id: 'room-wall-snapshot' });
  const owner = room.addPlayer({ id: 'owner', x: 8, z: 8 });
  room.start();
  const wall = room.addBarrier({ ownerId: owner.id, x: 0, z: 0, nx: 1, nz: 0 });
  const snapshot = room.snapshot();
  assert.equal(snapshot.walls.length, 1);
  assert.equal(snapshot.walls[0].owner, owner.id);
  assert.equal(snapshot.walls[0].h, owner.y + 2.6);
  assert.equal(snapshot.events.some(event => event.type === 'barrier_add'), true);
  assert.equal(wall.expiresAt, 4);
});

test('barrier expiry emits a removal event for connected clients', () => {
  const room = new MatchRoom({ id: 'room-wall-expiry-event' });
  const owner = room.addPlayer({ id: 'owner', x: 8, z: 8 });
  room.start();
  room.addBarrier({ ownerId: owner.id, x: 5, z: 5, nx: 1, nz: 0, duration: 0.01 });
  room.step(STEP_SECONDS, 20);
  assert.equal(room.snapshot().walls.length, 0);
  assert.equal(room.events.some(event => event.type === 'barrier_remove'), true);
});

test('server fighter HP comes from the shared class rules', () => {
  const room = new MatchRoom({ id: 'room-class-hp' });
  assert.equal(room.addPlayer({ id: 'p1', kind: 'root2' }).maxHp, 120);
  assert.equal(room.addPlayer({ id: 'p2', kind: 'abs' }).maxHp, 115);
});

test('server applies class damage multiplier and target guard in browser order', () => {
  const room = new MatchRoom({ id: 'room-class-damage' });
  const attacker = room.addPlayer({ id: 'attacker', kind: 'root2', x: 8, z: 8 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: -8, z: -8 });
  target.guard = 1;
  room.start();
  target.shield = 0;
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), true);
  assert.ok(Math.abs(target.hp - 95.45) < 1e-10);
});

test('server applies the configured bot difficulty multiplier', () => {
  const room = new MatchRoom({ id: 'room-bot-damage', difficulty: 0 });
  const bot = room.addBot({ id: 'bot', kind: 'root2', x: 8, z: 8 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: -8, z: -8 });
  room.start();
  target.shield = 0;
  assert.equal(room.applyDamage({ attackerId: bot.id, targetId: target.id, amount: 20 }), true);
  assert.ok(Math.abs(target.hp - 92.85) < 1e-10);
});

test('server preserves absorb healing before class damage multipliers', () => {
  const room = new MatchRoom({ id: 'room-absorb' });
  const attacker = room.addPlayer({ id: 'attacker', x: 8, z: 8 });
  const target = room.addPlayer({ id: 'target', x: -8, z: -8 });
  target.hp = 80;
  target.absorb = 1;
  room.start();
  target.shield = 0;
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), false);
  assert.equal(target.hp, 90);
});

test('server heals the attacker by 30 after a kill', () => {
  const room = new MatchRoom({ id: 'room-kill-heal' });
  const attacker = room.addPlayer({ id: 'attacker', x: 8, z: 8 });
  const target = room.addPlayer({ id: 'target', x: -8, z: -8 });
  attacker.hp = 50;
  target.hp = 10;
  room.start();
  target.shield = 0;
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), true);
  assert.equal(target.alive, false);
  assert.equal(attacker.kills, 1);
  assert.equal(attacker.hp, 80);
});

test('sequenced action commands survive a later button-release packet', () => {
  const room = new MatchRoom({ id: 'room-action-edge' });
  room.addPlayer({ id: 'p1', name: 'Player' });
  room.start();
  assert.equal(room.submitInput('p1', input(1, { actions: [{ seq: 1, type: 'skillQ' }] }), 100), true);
  assert.equal(room.submitInput('p1', input(2, { actions: [] }), 101), true);
  room.step(STEP_SECONDS, 110);
  const action = room.events.find(event => event.actionSeq === 1);
  assert.equal(action.action, 'skillQ');
  assert.equal(room.snapshot().fighters[0].actionAck, 1);
});

test('repeated action packets are acknowledged but never execute twice', () => {
  const room = new MatchRoom({ id: 'room-action-dedupe' });
  room.addPlayer({ id: 'p1', name: 'Player' });
  room.start();
  room.submitInput('p1', input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.submitInput('p1', input(2, { actions: [{ seq: 1, type: 'attack' }] }), 101);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.events.filter(event => event.actionSeq === 1).length, 1);
});

test('reliable jump action is processed even when the current jump button is released', () => {
  const room = new MatchRoom({ id: 'room-action-jump' });
  const fighter = room.addPlayer({ id: 'p1', name: 'Player' });
  room.start();
  room.submitInput('p1', input(1, { actions: [{ seq: 1, type: 'jump' }] }), 100);
  room.submitInput('p1', input(2, { actions: [] }), 101);
  room.step(STEP_SECONDS, 110);
  assert.ok(fighter.vy > 0);
});

test('rejects malformed or unordered action commands', () => {
  assert.equal(validateInput(input(1, { actions: [{ seq: 1, type: 'skillQ', extra: true }] })), false);
  assert.equal(validateInput(input(1, { actions: [{ seq: 2, type: 'skillQ' }, { seq: 1, type: 'skillE' }] })), false);
  assert.equal(validateInput(input(1, { actions: [{ seq: 1, type: 'teleport' }] })), false);
  assert.equal(validateInput(input(1, { actions: Array(9).fill({ seq: 1, type: 'attack' }) })), false);
});

test('stale client input discards queued actions instead of firing them late', () => {
  const room = new MatchRoom({ id: 'room-action-stale' });
  room.addPlayer({ id: 'p1', name: 'Player' });
  room.start();
  room.submitInput('p1', input(1, { actions: [{ seq: 1, type: 'skillE' }] }), 100);
  room.step(STEP_SECONDS, 1000);
  assert.equal(room.events.some(event => event.actionSeq === 1), false);
});

test('server enforces class-specific attack and ability cooldowns', () => {
  const room = new MatchRoom({ id: 'room-server-cooldowns' });
  const fighter = room.addPlayer({ id: 'p1', kind: 'root2' });
  room.start();
  room.submitInput('p1', input(1, { actions: [
    { seq: 1, type: 'attack' }, { seq: 2, type: 'skillQ' }
  ] }), 100);
  room.submitInput('p1', input(2, { actions: [
    { seq: 3, type: 'attack' }, { seq: 4, type: 'skillQ' }
  ] }), 101);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.events.filter(event => event.action === 'attack').length, 1);
  assert.equal(room.events.filter(event => event.action === 'skillQ').length, 1);
  assert.ok(Math.abs(fighter.cooldowns.attack - 1.15) < 1e-10);
  assert.ok(Math.abs(fighter.cooldowns.skillQ - 10) < 1e-10);
  assert.equal(room.snapshot().fighters[0].cooldowns.skillQ, fighter.cooldowns.skillQ);
});

test('server cooldowns expire from simulation time and permit the next attack', () => {
  const room = new MatchRoom({ id: 'room-cooldown-expiry' });
  room.addPlayer({ id: 'p1', kind: 'root2' });
  room.start();
  room.submitInput('p1', input(1, { actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 100);
  for (let i = 0; i < 70; i++) {
    const now = 120 + i * 16;
    room.submitInput('p1', input(i + 2, { actions: [] }), now);
    room.step(STEP_SECONDS, now);
  }
  room.submitInput('p1', input(72, { actions: [{ seq: 2, type: 'attack' }] }), 1300);
  room.step(STEP_SECONDS, 1300);
  assert.equal(room.events.filter(event => event.action === 'attack').length, 2);
});

test('each class uses its own Q and E cooldown values', () => {
  const room = new MatchRoom({ id: 'room-class-cooldowns' });
  const sin = room.addPlayer({ id: 'sin', kind: 'sin' });
  const exp = room.addPlayer({ id: 'exp', kind: 'exp' });
  room.start();
  room.submitInput('sin', input(1, { actions: [{ seq: 1, type: 'skillQ' }, { seq: 2, type: 'skillE' }] }), 100);
  room.submitInput('exp', input(1, { actions: [{ seq: 1, type: 'skillQ' }, { seq: 2, type: 'skillE' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(Math.abs(sin.cooldowns.skillQ - 8) < 1e-10);
  assert.ok(Math.abs(sin.cooldowns.skillE - 9) < 1e-10);
  assert.ok(Math.abs(exp.cooldowns.skillQ - 9) < 1e-10);
  assert.ok(Math.abs(exp.cooldowns.skillE - 11) < 1e-10);
});

test('spawn shield prevents damage until its authoritative duration expires', () => {
  const room = new MatchRoom({ id: 'room-spawn-shield' });
  const attacker = room.addPlayer({ id: 'attacker' });
  const target = room.addPlayer({ id: 'target' });
  room.start();
  assert.equal(target.shield, 1.5);
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), false);
  assert.equal(target.hp, target.maxHp);
  for (let i = 0; i < 90; i++) room.step(STEP_SECONDS, 100 + i * 17);
  assert.equal(target.shield, 0);
});

test('match regenerates two HP per second after five seconds without combat', () => {
  const room = new MatchRoom({ id: 'room-regen' });
  const fighter = room.addPlayer({ id: 'p1' });
  room.start();
  fighter.shield = 0;
  fighter.hp = 100;
  fighter.calm = 0;
  room.step(STEP_SECONDS, 100);
  assert.ok(Math.abs(fighter.hp - (100 + 2 * STEP_SECONDS)) < 1e-10);
});

test('damage resets the five-second regeneration delay', () => {
  const room = new MatchRoom({ id: 'room-calm' });
  const attacker = room.addPlayer({ id: 'attacker' });
  const target = room.addPlayer({ id: 'target' });
  room.start();
  attacker.shield = 0; target.shield = 0;
  target.hp = 100;
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 10 }), true);
  assert.equal(target.calm, 5);
  room.step(STEP_SECONDS, 100);
  assert.ok(target.hp < 100);
});

test('killed fighter respawns after three seconds at a safe spawn with protection', () => {
  const room = new MatchRoom({ id: 'room-respawn' });
  const attacker = room.addPlayer({ id: 'attacker', x: 8, z: 8 });
  const target = room.addPlayer({ id: 'target', x: -8, z: -8 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  target.hp = 1;
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), true);
  assert.equal(target.alive, false);
  assert.equal(target.respawnAt, 3);
  for (let i = 0; i < 179; i++) room.step(STEP_SECONDS, 100 + i * 17);
  assert.equal(target.alive, false);
  room.step(STEP_SECONDS, 4000);
  assert.equal(target.alive, true);
  assert.equal(target.hp, target.maxHp);
  assert.equal(target.shield, 1.5);
  assert.equal(target.respawnAt, null);
  assert.equal(room.events.some(event => event.type === 'respawn' && event.playerId === target.id), true);
});

test('frags mode ends at seven kills and publishes the winner', () => {
  const room = new MatchRoom({ id: 'room-frag-goal' });
  const attacker = room.addPlayer({ id: 'attacker' });
  const target = room.addPlayer({ id: 'target' });
  room.start();
  attacker.kills = 6;
  attacker.shield = 0; target.shield = 0; target.hp = 1;
  assert.equal(room.applyDamage({ attackerId: attacker.id, targetId: target.id, amount: 20 }), true);
  assert.equal(room.status, 'over');
  assert.equal(room.winnerId, attacker.id);
  assert.equal(room.snapshot().winnerId, attacker.id);
});

test('time mode ends at 300 seconds and resolves ties by deaths', () => {
  const room = new MatchRoom({ id: 'room-time-limit', mode: 'time' });
  const first = room.addPlayer({ id: 'first' });
  const second = room.addPlayer({ id: 'second' });
  room.start();
  first.kills = 3; second.kills = 2;
  room.elapsed = 300 - STEP_SECONDS;
  room.step(STEP_SECONDS, 1000);
  assert.equal(room.status, 'over');
  assert.equal(room.winnerId, first.id);
  assert.equal(room.snapshot().timeLeft, 0);
});

test('time mode returns a draw when kills and deaths are tied', () => {
  const room = new MatchRoom({ id: 'room-time-draw', mode: 'time' });
  room.addPlayer({ id: 'first' }); room.addPlayer({ id: 'second' });
  room.start();
  room.elapsed = 300 - STEP_SECONDS;
  room.step(STEP_SECONDS, 1000);
  assert.equal(room.status, 'over');
  assert.equal(room.winnerId, null);
});

test('1/x E creates a server-owned wall aligned to the fighter aim', () => {
  const room = new MatchRoom({ id: 'room-inv-wall' });
  const fighter = room.addPlayer({ id: 'inv', kind: 'inv', x: 0, z: 0 });
  room.start();
  room.submitInput('inv', input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillE' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.walls.length, 1);
  assert.equal(room.walls[0].owner, 'inv');
  assert.ok(Math.abs(room.walls[0].x - 2.4) < 1e-10);
  assert.ok(Math.abs(room.walls[0].nx - 1) < 1e-10);
  assert.ok(Math.abs(room.walls[0].h - (fighter.y + 2.6)) < 1e-10);
  assert.ok(Math.abs(room.walls[0].expiresAt - (4 + STEP_SECONDS)) < 1e-10);
});

test('server 1/x wall blocks hostile damage but not its owner', () => {
  const room = new MatchRoom({ id: 'room-inv-wall-gate' });
  const owner = room.addPlayer({ id: 'owner', kind: 'inv', x: -1, z: 0 });
  const enemy = room.addPlayer({ id: 'enemy', kind: 'root2', x: 2.2, z: 0 });
  const other = room.addPlayer({ id: 'other', kind: 'sin', x: -2.2, z: 0 });
  room.start();
  owner.shield = 0; enemy.shield = 0; other.shield = 0;
  room.submitInput(owner.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillE' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.walls.length, 1);
  assert.ok(Math.abs(room.walls[0].baseY - owner.y) < 1e-10);
  assert.ok(Math.abs(room.walls[0].x - 1.4) < 1e-10);
  const { segmentBlockedByBarrier } = require('../src/arena-geometry');
  assert.equal(segmentBlockedByBarrier(
    { x: other.x, y: other.y + 1, z: other.z },
    { x: enemy.x, y: enemy.y + 1, z: enemy.z },
    room.walls[0]
  ), true);
  assert.equal(room.applyDamage({ attackerId: other.id, targetId: enemy.id, amount: 20 }), false);
  assert.equal(room.walls[0].owner, owner.id);
  const { segmentBlockedByAnyBarrier } = require('../src/arena-geometry');
  assert.equal(segmentBlockedByAnyBarrier(
    { x: owner.x, y: owner.y + 1, z: owner.z },
    { x: enemy.x, y: enemy.y + 1, z: enemy.z },
    room.walls, owner.id
  ), false);
  assert.equal(owner.alive, true);
  assert.equal(enemy.alive, true);
  assert.equal(enemy.shield, 0);
  assert.equal(room.status, 'playing');
  assert.equal(room.applyDamage({ attackerId: owner.id, targetId: enemy.id, amount: 20 }), true);
});

test('1/x Q teleports along aim to a reachable safe point', () => {
  const room = new MatchRoom({ id: 'room-inv-teleport' });
  const fighter = room.addPlayer({ id: 'inv', kind: 'inv', x: 0, z: 0 });
  room.start();
  room.submitInput('inv', input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(fighter.x > 8.5 && fighter.x <= 10);
  assert.ok(room.events.some(event => event.type === 'teleport' && event.playerId === 'inv'));
});

test('class E/Q abilities apply server-owned defensive states', () => {
  const room = new MatchRoom({ id: 'room-class-ability-states' });
  const root2 = room.addPlayer({ id: 'root2', kind: 'root2' });
  const sin = room.addPlayer({ id: 'sin', kind: 'sin' });
  const sq = room.addPlayer({ id: 'sq', kind: 'sq' });
  const exp = room.addPlayer({ id: 'exp', kind: 'exp' });
  const abs = room.addPlayer({ id: 'abs', kind: 'abs' });
  const tan = room.addPlayer({ id: 'tan', kind: 'tan' });
  room.start();
  for (const fighter of [root2, sin, sq, exp, abs, tan]) fighter.shield = 0;
  for (const [fighter, type] of [[root2, 'skillE'], [sin, 'skillE'], [sq, 'skillE'], [exp, 'skillE'], [abs, 'skillQ'], [tan, 'skillE']]) {
    room.submitInput(fighter.id, input(1, { actions: [{ seq: 1, type }] }), 100);
  }
  room.step(STEP_SECONDS, 110);
  assert.equal(root2.squared, 2);
  assert.ok(sin.shield > 1.2 && sin.boost > 1.2);
  assert.ok(sq.guard > 2.4);
  assert.equal(exp.overdrive, 3);
  assert.ok(abs.absorb > 1.4);
  assert.ok(tan.echo > 3.9);
});

test('|x| E starts a server dash, moves on the original two-angle arc and hits once', () => {
  const room = new MatchRoom({ id: 'room-abs-dash' });
  const fighter = room.addPlayer({ id: 'abs', kind: 'abs', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 0.6, z: 0 });
  room.start();
  fighter.shield = 0; target.shield = 0;
  room.submitInput(fighter.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillE' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(fighter.x > 0.2);
  assert.ok(fighter.dash);
  const hpAfterFirstHit = target.hp;
  assert.ok(hpAfterFirstHit < target.maxHp);
  room.submitInput(fighter.id, input(2, { aimX: 10, aimZ: 0, actions: [] }), 120);
  room.step(STEP_SECONDS, 130);
  assert.equal(target.hp, hpAfterFirstHit);
  assert.equal(room.snapshot().fighters.find(f => f.id === fighter.id).dash !== null, true);
});

test('x² Q performs the shared parabolic leap and lands with an area hit', () => {
  const room = new MatchRoom({ id: 'room-sq-leap' });
  const fighter = room.addPlayer({ id: 'sq', kind: 'sq', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 5, z: 0 });
  room.start();
  fighter.shield = 0; target.shield = 0;
  room.submitInput(fighter.id, input(1, { aimX: 5, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(fighter.leap);
  assert.ok(fighter.y > 0);
  for (let i = 0; i < 47; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(fighter.leap, null);
  assert.ok(target.hp < target.maxHp - 10);
  assert.ok(room.events.some(event => event.type === 'leap_land' && event.playerId === fighter.id));
});

test('1/x basic attack applies inverse-distance damage and pulls the target', () => {
  const room = new MatchRoom({ id: 'room-inv-pull' });
  const attacker = room.addPlayer({ id: 'inv', kind: 'inv', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(target.hp < target.maxHp - 30);
  assert.ok(target.x < 1.5);
  assert.ok(room.events.some(event => event.type === 'pull_hit' && event.targetId === target.id));
});

test('1/x pull ray stops at a hostile wall before reaching the target', () => {
  const room = new MatchRoom({ id: 'room-inv-pull-wall' });
  const attacker = room.addPlayer({ id: 'inv', kind: 'inv', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'pull_hit'), false);
});

test('eˣ basic attack launches a server projectile and applies heat damage on impact', () => {
  const room = new MatchRoom({ id: 'room-exp-heat' });
  const attacker = room.addPlayer({ id: 'exp', kind: 'exp', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.projectiles.length, 1);
  assert.equal(room.snapshot().projectiles.length, 1);
  for (let i = 0; i < 12; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.hp < target.maxHp);
  assert.equal(room.projectiles.length, 0);
  assert.equal(attacker.heatStacks, 1);
  assert.equal(attacker.heatTargetId, target.id);
  assert.ok(room.events.some(event => event.type === 'heat_hit' && event.targetId === target.id));
});

test('eˣ projectile is stopped by a hostile wall before it can hit', () => {
  const room = new MatchRoom({ id: 'room-exp-wall' });
  const attacker = room.addPlayer({ id: 'exp', kind: 'exp', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 12; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'heat_hit'), false);
  assert.equal(room.projectiles.length, 0);
});

test('eˣ Q creates a delayed ignition zone at the aimed point', () => {
  const room = new MatchRoom({ id: 'room-exp-ignition' });
  const attacker = room.addPlayer({ id: 'exp', kind: 'exp', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 1.5, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.zones.length, 1);
  assert.equal(room.zones[0].label, 'eˣ ignition');
  assert.equal(room.zones[0].delay, 0.65);
  assert.equal(target.hp, target.maxHp);
  target.y = room.zones[0].y;
  for (let i = 0; i < 42; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.hp < target.maxHp);
  assert.ok(room.events.some(event => event.type === 'zone_hit' && event.targetId === target.id));
});

test('eˣ ignition zone damage is blocked by a hostile wall', () => {
  const room = new MatchRoom({ id: 'room-exp-ignition-wall' });
  const attacker = room.addPlayer({ id: 'exp', kind: 'exp', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 4, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  target.y = room.zones[0].y;
  room.addBarrier({ ownerId: target.id, x: 4.5, z: 0, nx: 1, nz: 0, half: 3, baseY: target.y });
  for (let i = 0; i < 42; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'damage' && event.targetId === target.id), false);
});

test('sin whip requires alignment with its curved path instead of sweeping a broad lane', () => {
  const room = new MatchRoom({ id: 'room-sin-whip' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: -2, z: 0 });
  const aligned = room.addPlayer({ id: 'aligned', kind: 'root2', x: 1.5, z: 0 });
  const dodged = room.addPlayer({ id: 'dodged', kind: 'sq', x: 2.5, z: 0 });
  room.start();
  attacker.shield = 0; aligned.shield = 0; dodged.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.ok(aligned.hp < aligned.maxHp);
  assert.equal(dodged.hp, dodged.maxHp);
  assert.equal(room.events.filter(event => event.type === 'whip_hit').length, 1);
});

test('sin whip is stopped by a hostile 1/x wall', () => {
  const room = new MatchRoom({ id: 'room-sin-whip-wall' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'whip_hit'), false);
});

test('√2 basic attack advances a server triangle and damages fighters in its wedge', () => {
  const room = new MatchRoom({ id: 'room-root2-triangle' });
  const attacker = room.addPlayer({ id: 'root2', kind: 'root2', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 0, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.triangles.length, 1);
  assert.equal(room.snapshot().triangles.length, 1);
  for (let i = 0; i < 5; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.hp < target.maxHp);
  assert.ok(room.events.some(event => event.type === 'triangle_hit' && event.targetId === target.id));
});

test('√2 E empowers the next triangle and consumes one charge', () => {
  const room = new MatchRoom({ id: 'room-root2-powered-triangle' });
  const attacker = room.addPlayer({ id: 'root2', kind: 'root2', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 0, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [
    { seq: 1, type: 'skillE' }, { seq: 2, type: 'attack' }
  ] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(attacker.squared, 1);
  assert.equal(room.triangles[0].full, true);
  for (let i = 0; i < 5; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.hp < target.maxHp - 20);
  assert.ok(room.events.some(event => event.type === 'triangle_hit' && event.full === true));
});

test('√2 triangle is stopped by a hostile wall', () => {
  const room = new MatchRoom({ id: 'room-root2-triangle-wall' });
  const attacker = room.addPlayer({ id: 'root2', kind: 'root2', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 0, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: -0.5, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 10; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'damage' && event.targetId === target.id), false);
});

test('|x| basic attack launches two piercing spear rays and damages a target', () => {
  const room = new MatchRoom({ id: 'room-abs-spears' });
  const attacker = room.addPlayer({ id: 'abs', kind: 'abs', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.projectiles.length, 2);
  assert.ok(room.projectiles.every(projectile => projectile.type === 'spear' && projectile.bounce === 2));
  for (let i = 0; i < 10; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.hp < target.maxHp - 10);
  assert.ok(room.events.filter(event => event.type === 'spear_hit' && event.targetId === target.id).length >= 1);
});

test('|x| spear rays bounce from a hostile wall instead of hitting through it', () => {
  const room = new MatchRoom({ id: 'room-abs-spear-wall' });
  const attacker = room.addPlayer({ id: 'abs', kind: 'abs', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 20; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'spear_hit'), false);
  assert.ok(room.events.some(event => event.type === 'damage') === false);
});

test('x² basic attack creates a delayed square zone with a three-step series', () => {
  const room = new MatchRoom({ id: 'room-sq-zone' });
  const attacker = room.addPlayer({ id: 'sq', kind: 'sq', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 1.5, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.zones.length, 1);
  assert.equal(room.zones[0].square, true);
  assert.equal(room.zones[0].r, 0.9);
  assert.equal(attacker.series, 1);
  assert.equal(room.snapshot().zones.length, 1);
  for (let i = 0; i < 34; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.hp < target.maxHp - 10);
  assert.ok(room.events.some(event => event.type === 'zone_hit' && event.targetId === target.id));
});

test('x² square series advances radius and damage, then resets after timeout', () => {
  const room = new MatchRoom({ id: 'room-sq-series' });
  const attacker = room.addPlayer({ id: 'sq', kind: 'sq' });
  room.start();
  attacker.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 5, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 55; i++) room.step(STEP_SECONDS, 120 + i * 16);
  attacker.cooldowns.attack = 0;
  room.submitInput(attacker.id, input(2, { aimX: 5, aimZ: 0, actions: [{ seq: 2, type: 'attack' }] }), 1100);
  room.step(STEP_SECONDS, 1110);
  assert.equal(attacker.series, 2);
  assert.equal(room.zones[0].r, 1.4);
  assert.equal(room.zones[0].damage, 24);
  for (let i = 0; i < 160; i++) room.step(STEP_SECONDS, 1200 + i * 16);
  attacker.cooldowns.attack = 0;
  room.submitInput(attacker.id, input(3, { aimX: 5, aimZ: 0, actions: [{ seq: 3, type: 'attack' }] }), 4000);
  room.step(STEP_SECONDS, 4010);
  assert.equal(attacker.series, 1);
  assert.equal(room.zones[0].r, 0.9);
});

test('tan Q creates three shared-once pillar lanes and each fighter is hit only once', () => {
  const room = new MatchRoom({ id: 'room-tan-pillars' });
  const attacker = room.addPlayer({ id: 'tan', kind: 'tan', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 2.7, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.zones.length, 12);
  assert.ok(room.zones.every(zone => zone.once instanceof Set));
  for (let i = 0; i < 40; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(room.events.filter(event => event.type === 'zone_hit' && event.targetId === target.id).length, 1);
  assert.ok(target.hp < target.maxHp);
});

test('x² zone damage still obeys the central hostile-wall gate', () => {
  const room = new MatchRoom({ id: 'room-sq-zone-wall' });
  const attacker = room.addPlayer({ id: 'sq', kind: 'sq', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 1.5, aimZ: 0, actions: [{ seq: 1, type: 'attack' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 34; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'damage' && event.targetId === target.id), false);
});

test('√2 Q cage slows nearby fighters, then deals delayed area damage', () => {
  const room = new MatchRoom({ id: 'room-root2-cage' });
  const attacker = room.addPlayer({ id: 'root2', kind: 'root2', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 1, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.cages.length, 1);
  for (let i = 0; i < 22; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.ok(target.held > 0);
  for (let i = 0; i < 45; i++) room.step(STEP_SECONDS, 500 + i * 16);
  assert.ok(target.hp < target.maxHp - 20);
  assert.equal(room.cages.length, 0);
  assert.ok(room.events.some(event => event.type === 'cage_hit' && event.targetId === target.id));
});

test('√2 cage damage is blocked by a hostile wall', () => {
  const room = new MatchRoom({ id: 'room-root2-cage-wall' });
  const attacker = room.addPlayer({ id: 'root2', kind: 'root2', x: -2, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'sin', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 1.5, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 66; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'damage' && event.targetId === target.id), false);
});

test('sin Q emits three expanding rings, each hitting a fighter once', () => {
  const room = new MatchRoom({ id: 'room-sin-rings' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  assert.equal(room.rings.length, 3);
  for (let i = 0; i < 110; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(room.events.filter(event => event.type === 'ring_hit' && event.targetId === target.id).length, 3);
  assert.ok(target.hp < target.maxHp - 25);
  assert.equal(room.rings.length, 0);
});

test('sin ring hits cannot damage through a hostile wall', () => {
  const room = new MatchRoom({ id: 'room-sin-ring-wall' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0; target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0.7, z: 0, nx: 1, nz: 0, half: 3, baseY: attacker.y });
  room.submitInput(attacker.id, input(1, { aimX: 10, aimZ: 0, actions: [{ seq: 1, type: 'skillQ' }] }), 100);
  room.step(STEP_SECONDS, 110);
  for (let i = 0; i < 100; i++) room.step(STEP_SECONDS, 120 + i * 16);
  assert.equal(target.hp, target.maxHp);
  assert.equal(room.events.some(event => event.type === 'damage' && event.targetId === target.id), false);
});


test('sin basic whip has a narrow, dodgeable hit corridor', () => {
  const room = new MatchRoom({ id: 'sin-narrow-hit' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 4 });
  room.start();
  attacker.face = 0;
  target.y = attacker.y;
  target.shield = 0;
  const before = target.hp;
  room.attackSinWhip(attacker);
  assert.equal(target.hp, before, 'a target offset from the wave path should evade it');
});

test('sin basic whip still hits a target directly on the wave path', () => {
  const room = new MatchRoom({ id: 'sin-precise-hit' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: Math.sin(4 * 1.8) * 0.9, z: 4 });
  room.start();
  attacker.face = 0;
  target.y = attacker.y;
  target.shield = 0;
  const before = target.hp;
  room.attackSinWhip(attacker);
  assert.ok(target.hp < before, 'accurate alignment with the sinusoidal path should connect');
});

test('red heat shots are slower and narrower, and build a short target-specific combo', () => {
  const room = new MatchRoom({ id: 'red-heat-combo' });
  const attacker = room.addPlayer({ id: 'red', kind: 'exp', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 0, z: 5 });
  room.start();
  attacker.face = 0;
  attacker.input.aimX = 0;
  attacker.input.aimZ = 10;
  target.y = attacker.y;
  target.shield = 0;
  room.executeAction(attacker, { type: 'attack' });
  assert.equal(room.projectiles[0].speed, 18);
  assert.equal(room.projectiles[0].width, 0.62);
  for (let i = 0; i < 20; i++) room.step(STEP_SECONDS, 100);
  assert.equal(attacker.heatTargetId, target.id);
  assert.equal(attacker.heatStacks, 1);
  assert.ok(target.hp < target.maxHp);
  const firstHitHp = target.hp;
  room.executeAction(attacker, { type: 'attack' });
  for (let i = 0; i < 20; i++) room.step(STEP_SECONDS, 100);
  assert.equal(attacker.heatStacks, 2);
  assert.ok(firstHitHp - target.hp > target.maxHp - firstHitHp,
    'the second consecutive hit on the same target should deal more damage');

});

test('red Q creates a delayed, avoidable ignition zone at the aimed point', () => {
  const room = new MatchRoom({ id: 'red-ignition-zone' });
  const attacker = room.addPlayer({ id: 'red', kind: 'exp', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 0, z: 10 });
  room.start();
  attacker.input.aimX = 0;
  attacker.input.aimZ = 10;
  target.shield = 0;
  room.executeAction(attacker, { type: 'skillQ' });
  assert.equal(room.zones.length, 1);
  assert.equal(room.zones[0].delay, 0.65);
  assert.equal(target.hp, target.maxHp);
  target.y = room.zones[0].y;
  for (let i = 0; i < 42; i++) room.step(STEP_SECONDS, 100);
  assert.ok(target.hp < target.maxHp, 'target that stays in the telegraphed zone should be hit');
});

test('red E empowers three heat shots and is represented in snapshots', () => {
  const room = new MatchRoom({ id: 'red-overdrive' });
  const attacker = room.addPlayer({ id: 'red', kind: 'exp' });
  room.start();
  room.executeAction(attacker, { type: 'skillE' });
  assert.equal(attacker.overdrive, 3);
  assert.equal(room.snapshot().fighters.find(f => f.id === attacker.id).overdrive, 3);
  room.executeAction(attacker, { type: 'attack' });
  assert.equal(room.projectiles[0].empowered, true);
  assert.equal(room.snapshot().projectiles[0].empowered, true);
});

test('red ignition damage is blocked by a hostile 1/x wall', () => {
  const room = new MatchRoom({ id: 'red-ignition-wall' });
  const attacker = room.addPlayer({ id: 'red', kind: 'exp', x: -3, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 3, z: 0 });
  room.start();
  target.shield = 0;
  room.addBarrier({ ownerId: target.id, x: 0, z: 0, nx: 1, nz: 0, half: 3 });
  assert.equal(room.applyDamage({
    attackerId: attacker.id, targetId: target.id, amount: 30,
    origin: { x: -1, y: target.y + 1, z: 0 }
  }), false);
  assert.equal(target.hp, target.maxHp);
});


test('sin Q ring uses a narrow radial hit band that a small positional error avoids', () => {
  const room = new MatchRoom({ id: 'sin-ring-narrow-band' });
  const attacker = room.addPlayer({ id: 'sin', kind: 'sin', x: 0, z: 0 });
  const target = room.addPlayer({ id: 'target', kind: 'root2', x: 1.5, z: 0 });
  room.start();
  attacker.shield = 0;
  target.shield = 0;
  target.y = attacker.y;
  room.rings.push({ id: 1, owner: attacker.id, x: 0, y: attacker.y + 0.4, z: 0,
    t: 2 / 9 - STEP_SECONDS, hit: [] });
  room.updateRings(STEP_SECONDS);
  assert.equal(target.hp, target.maxHp, 'being half a unit inside/outside the ring edge should miss');
  room.rings[0].t = 1.5 / 9 - STEP_SECONDS;
  room.updateRings(STEP_SECONDS);
  assert.ok(target.hp < target.maxHp, 'standing on the ring edge should be hit');
});
