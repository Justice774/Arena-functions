'use strict';

const crypto = require('node:crypto');
const { AuthoritativeRoom } = require('./authoritative-room');
const { createFighterState, respawnFighter } = require('./arena-lifecycle');
const { createArena } = require('./arena-simulation');
const { createMatchState, simulateMatchTick, serializeMatchState } = require('./arena-match');
const { kindDescriptor, KINDS } = require('./arena-kinds');

const MAX_ROOM_PLAYERS = 10;

class ArenaRoom {
  constructor(options = {}) {
    if (typeof options.id !== 'string' || !options.id) throw new TypeError('room id is required');
    this.id = options.id;
    this.ownerId = options.ownerId || null;
    this.players = new Map();
    this.match = null;
    this.runtime = null;
    this.stopped = false;
  }

  addPlayer(id, metadata = {}) {
    if (this.stopped || this.runtime || typeof id !== 'string' || !id ||
        this.players.has(id) || this.players.size >= MAX_ROOM_PLAYERS) return false;
    this.players.set(id, {
      id,
      nick: typeof metadata.nick === 'string' ? metadata.nick.slice(0, 14) : 'Игрок',
      kind: Object.prototype.hasOwnProperty.call(KINDS, metadata.kind) ? metadata.kind : 'root2'
    });
    if (!this.ownerId) this.ownerId = id;
    return true;
  }

  updatePresence(id, patch = {}) {
    const player = this.players.get(id);
    if (!player || !patch || typeof patch !== 'object') return false;
    if (typeof patch.nick === 'string') player.nick = patch.nick.slice(0, 14);
    if (typeof patch.kind === 'string' && Object.prototype.hasOwnProperty.call(KINDS, patch.kind)) {
      player.kind = patch.kind;
    }
    return true;
  }

  transferOwnership(disconnectedId, nextOwnerId) {
    if (this.ownerId !== disconnectedId || !this.players.has(nextOwnerId)) return false;
    this.ownerId = nextOwnerId;
    return true;
  }

  removePlayer(id) {
    if (!this.players.has(id)) return false;
    this.players.delete(id);
    if (this.runtime) {
      this.runtime.removePlayer(id);
      const fighter = this.match.fighters.find(f => f.clientId === id);
      if (fighter) {
        fighter.gone = true;
        fighter.alive = false;
        fighter.dead = 1e9;
      }
    }
    if (this.ownerId === id) this.ownerId = this.players.keys().next().value || null;
    if (!this.players.size) this.stop();
    return true;
  }

  startMatch(requesterId, settings = {}) {
    if (this.stopped || requesterId !== this.ownerId || !this.players.size) return false;
    if (this.runtime && !this.match.finished) return false;
    if (this.runtime) {
      this.runtime.stop();
      this.runtime = null;
      this.match = null;
    }
    const playerEntries = [...this.players.values()];
    const requestedBots = Array.isArray(settings.bots) ? settings.bots : [];
    const botRoster = requestedBots.slice(0, MAX_ROOM_PLAYERS - playerEntries.length)
      .map((bot, i) => ({
        kind: bot && Object.prototype.hasOwnProperty.call(KINDS, bot.kind) ? bot.kind : Object.keys(KINDS)[i % 7],
        name: bot && typeof bot.name === 'string' ? bot.name.slice(0, 24) : 'Бот ' + (i + 1)
      }));
    const coop = settings.coop === true;
    const matchId = crypto.randomUUID();
    const fighters = playerEntries.map((player, index) => {
      const fighter = createFighterState({
        id: player.id, kind: player.kind, team: coop ? 1 : index + 1,
        descriptor: kindDescriptor(player.kind), bot: false
      });
      fighter.clientId = player.id;
      fighter.name = player.nick;
      return fighter;
    });
    botRoster.forEach((bot, index) => {
      const id = 'bot-' + matchId.slice(0, 8) + '-' + index;
      const fighter = createFighterState({
        id, kind: bot.kind, team: coop ? 2 : playerEntries.length + index + 1,
        descriptor: kindDescriptor(bot.kind), bot: true
      });
      fighter.name = bot.name;
      fighters.push(fighter);
    });

    const arena = createArena();
    for (const fighter of fighters) respawnFighter(fighter, fighters, arena, settings.random);
    this.match = createMatchState({
      matchId, fighters, arena, mode: settings.mode === 'time' ? 'time' : 'frags',
      timeLimit: Number.isFinite(settings.timeLimit) ? settings.timeLimit : 300,
      goal: Number.isFinite(settings.goal) ? settings.goal : 7,
      difficulty: settings.difficulty,
      coop,
      random: typeof settings.random === 'function' ? settings.random : undefined
    });
    for (const fighter of fighters) fighter.difficulty = this.match.difficulty;
    this.runtime = new AuthoritativeRoom({
      roomId: this.id, tickRate: 60, snapshotRate: 20,
      maxPlayers: MAX_ROOM_PLAYERS, initialState: this.match,
      simulateTick: (state, inputs, dt, tick) => simulateMatchTick(state, inputs, dt, tick),
      serializeState: serializeMatchState
    });
    for (const player of playerEntries) {
      this.runtime.addPlayer(player.id, { nick: player.nick, kind: player.kind });
    }
    return matchId;
  }

  submitInput(id, packet, nowMs) {
    return !!this.runtime && this.runtime.submitInput(id, packet, nowMs);
  }

  advance(nowMs) {
    if (!this.runtime) return { steps: 0, snapshot: null, droppedMs: 0 };
    return this.runtime.advance(nowMs);
  }

  snapshot(nowMs) {
    return this.runtime ? this.runtime.snapshot(nowMs) : null;
  }

  stop() {
    if (this.stopped) return;
    this.stopped = true;
    if (this.runtime) this.runtime.stop();
    this.runtime = null;
    this.match = null;
    this.players.clear();
  }
}

module.exports = { ArenaRoom, MAX_ROOM_PLAYERS };
