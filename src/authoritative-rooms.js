'use strict';

const { MatchRoom, FixedStepRunner, MAX_HUMAN_PLAYERS } = require('./simulation');

const MAX_ROOMS = 200;

class AuthoritativeRoomManager {
  constructor({ maxRooms = MAX_ROOMS, maxPlayers = MAX_HUMAN_PLAYERS, maxCatchUpTicks = 5 } = {}) {
    if (!Number.isInteger(maxRooms) || maxRooms < 1 || maxRooms > 10000) throw new RangeError('maxRooms must be 1..10000');
    if (!Number.isInteger(maxPlayers) || maxPlayers < 1 || maxPlayers > MAX_HUMAN_PLAYERS) throw new RangeError('maxPlayers must be 1..10');
    this.maxRooms = maxRooms;
    this.maxPlayers = maxPlayers;
    this.rooms = new Map();
    this.playerRooms = new Map();
    this.runner = new FixedStepRunner({ rooms: this.rooms, maxCatchUpTicks });
  }

  createRoom({ roomId, player, mode = 'frags', difficulty = 1 } = {}) {
    if (typeof roomId !== 'string' || !/^[a-z0-9-]{5,64}$/.test(roomId)) throw new TypeError('Invalid room id');
    if (!player || typeof player.id !== 'string' || !player.id || this.playerRooms.has(player.id)) throw new Error('Invalid or already assigned player');
    if (this.rooms.has(roomId)) throw new Error('Room already exists');
    if (this.rooms.size >= this.maxRooms) throw new Error('Room capacity reached');
    const room = new MatchRoom({ id: roomId, mode, difficulty, maxPlayers: this.maxPlayers });
    room.addPlayer(player);
    room.ownerId = player.id;
    this.rooms.set(roomId, room);
    this.playerRooms.set(player.id, roomId);
    return room;
  }

  joinRoom(roomId, player) {
    const room = this.rooms.get(roomId);
    if (!room || room.status !== 'lobby') throw new Error('Room not found or already started');
    if (!player || typeof player.id !== 'string' || !player.id || this.playerRooms.has(player.id)) throw new Error('Invalid or already assigned player');
    const fighter = room.addPlayer(player);
    this.playerRooms.set(player.id, roomId);
    return fighter;
  }

  addBot(roomId, requesterId, bot) {
    const room = this.rooms.get(roomId);
    if (!room || room.ownerId !== requesterId || room.status !== 'lobby') throw new Error('Only the room owner can add bots in the lobby');
    return room.addBot(bot);
  }

  startRoom(roomId, requesterId) {
    const room = this.rooms.get(roomId);
    if (!room || room.ownerId !== requesterId) throw new Error('Only the room owner can start the match');
    return room.start();
  }

  submitInput(roomId, playerId, input, receivedAtMs) {
    const room = this.rooms.get(roomId);
    if (!room || this.playerRooms.get(playerId) !== roomId) return false;
    return room.submitInput(playerId, input, receivedAtMs);
  }

  leaveRoom(roomId, playerId) {
    const room = this.rooms.get(roomId);
    if (!room || this.playerRooms.get(playerId) !== roomId) return false;
    if (room.ownerId === playerId) {
      for (const id of room.fighters.keys()) this.playerRooms.delete(id);
      this.rooms.delete(roomId);
      return true;
    }
    room.removePlayer(playerId);
    this.playerRooms.delete(playerId);
    if (![...room.fighters.values()].some(fighter => !fighter.bot)) this.rooms.delete(roomId);
    return true;
  }

  advance(frameSeconds, nowMs = 0) {
    return this.runner.advance(frameSeconds, nowMs);
  }

  snapshot(roomId) {
    const room = this.rooms.get(roomId);
    return room ? room.snapshot() : null;
  }

  listRooms() {
    return [...this.rooms.values()].map(room => ({
      id: room.id, ownerId: room.ownerId, status: room.status,
      players: [...room.fighters.values()].filter(fighter => !fighter.bot).length,
      maxPlayers: room.maxPlayers
    }));
  }
}

module.exports = { AuthoritativeRoomManager, MAX_ROOMS };
