'use strict';

const crypto = require('crypto');
const { TICK_RATE } = require('./simulation');

const SNAPSHOT_INTERVAL_MS = 50; // 20 Hz snapshots over a 60 Hz simulation.
const CLASS_IDS = new Set(['root2', 'sin', 'sq', 'inv', 'exp', 'abs', 'tan']);

function plainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function validName(value) { return typeof value === 'string' && value.trim().length > 0 && value.length <= 14; }
function validKind(value) { return typeof value === 'string' && CLASS_IDS.has(value); }
function validRoomCode(value) { return typeof value === 'string' && /^[a-f0-9]{5}$/i.test(value); }

class AuthoritativeTransport {
  constructor(manager, { codeFactory = () => crypto.randomBytes(4).toString('hex').slice(0, 5) } = {}) {
    if (!manager || typeof manager.createRoom !== 'function') throw new TypeError('A room manager is required');
    this.manager = manager;
    this.codeFactory = codeFactory;
    this.clients = new Map();
    this.lastSnapshotAt = 0;
  }

  send(ws, payload) {
    if (ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  handle(ws) {
    if (!ws.clientId) ws.clientId = crypto.randomUUID();
    ws.authRoomId = null;
    ws.authPlayerId = ws.clientId;
    ws.on('message', raw => {
      if (ws.readyState !== 1) return;
      let message;
      try { message = JSON.parse(raw.toString()); } catch { this.send(ws, { type: 'error', code: 'BAD_JSON' }); return; }
      if (!plainObject(message) || typeof message.type !== 'string') { this.send(ws, { type: 'error', code: 'BAD_MESSAGE' }); return; }
      try { this.dispatch(ws, message); } catch (error) {
        this.send(ws, { type: 'error', code: 'REQUEST_REJECTED', message: String(error.message || 'Request rejected').slice(0, 120) });
      }
    });
    ws.on('close', () => this.detach(ws));
    ws.on('error', () => this.detach(ws));
    this.send(ws, { type: 'ready', protocol: 2, tickRate: TICK_RATE, snapshotRate: 20 });
  }

  dispatch(ws, message) {
    if (message.type === 'create') {
      if (ws.authRoomId || Object.keys(message).some(k => !['type', 'name', 'kind', 'mode', 'difficulty'].includes(k))) throw new Error('Already in a room or invalid fields');
      if (!validName(message.name) || !validKind(message.kind)) throw new Error('Invalid player name or class');
      const mode = message.mode === undefined ? 'frags' : message.mode;
      const difficulty = message.difficulty === undefined ? 1 : message.difficulty;
      if (!['frags', 'time'].includes(mode) || !Number.isInteger(difficulty) || difficulty < 0 || difficulty > 2) throw new Error('Invalid match settings');
      let roomCode, roomId;
      for (let attempt = 0; attempt < 8; attempt++) {
        roomCode = this.codeFactory().toLowerCase();
        if (!validRoomCode(roomCode)) throw new Error('Room code generator returned an invalid code');
        roomId = `arena-${roomCode}`;
        if (!this.manager.rooms.has(roomId)) break;
        roomId = null;
      }
      if (!roomId) throw new Error('Could not allocate a room code');
      this.manager.createRoom({ roomId, mode, difficulty, player: { id: ws.authPlayerId, name: message.name.trim(), kind: message.kind, x: 0, z: 0 } });
      ws.authRoomId = roomId;
      clearTimeout(ws.joinTimer); ws.joinTimer = null;
      this.clients.set(ws.authPlayerId, ws);
      this.send(ws, { type: 'joined', roomCode, roomId, playerId: ws.authPlayerId, owner: true, snapshot: this.manager.snapshot(roomId) });
      this.broadcastRoom(roomId);
      return;
    }
    if (message.type === 'join') {
      if (ws.authRoomId || Object.keys(message).some(k => !['type', 'roomCode', 'name', 'kind'].includes(k))) throw new Error('Already in a room or invalid fields');
      if (!validRoomCode(message.roomCode) || !validName(message.name) || !validKind(message.kind)) throw new Error('Invalid room code, name, or class');
      const roomCode = message.roomCode.toLowerCase();
      const roomId = `arena-${roomCode}`;
      this.manager.joinRoom(roomId, { id: ws.authPlayerId, name: message.name.trim(), kind: message.kind, x: 0, z: 0 });
      ws.authRoomId = roomId;
      clearTimeout(ws.joinTimer); ws.joinTimer = null;
      this.clients.set(ws.authPlayerId, ws);
      this.send(ws, { type: 'joined', roomCode, roomId, playerId: ws.authPlayerId, owner: false, snapshot: this.manager.snapshot(roomId) });
      this.broadcastRoom(roomId);
      return;
    }
    if (!ws.authRoomId) throw new Error('Join or create a room first');
    if (message.type === 'start') {
      if (Object.keys(message).length !== 1) throw new Error('Invalid start message');
      this.manager.startRoom(ws.authRoomId, ws.authPlayerId);
      this.broadcastRoom(ws.authRoomId);
      return;
    }
    if (message.type === 'input') {
      if (Object.keys(message).some(k => !['type', 'seq', 'mx', 'mz', 'aimX', 'aimZ', 'attack', 'skillQ', 'skillE', 'jump', 'actions'].includes(k))) throw new Error('Invalid input fields');
      const input = { seq: message.seq, mx: message.mx, mz: message.mz, aimX: message.aimX, aimZ: message.aimZ,
        attack: message.attack, skillQ: message.skillQ, skillE: message.skillE, jump: message.jump, actions: message.actions };
      if (!this.manager.submitInput(ws.authRoomId, ws.authPlayerId, input, Date.now())) return;
      return;
    }
    if (message.type === 'leave') {
      if (Object.keys(message).length !== 1) throw new Error('Invalid leave message');
      this.detach(ws);
      this.send(ws, { type: 'left' });
      return;
    }
    throw new Error('Unknown message type');
  }

  broadcastRoom(roomId) {
    const snapshot = this.manager.snapshot(roomId);
    if (!snapshot) return;
    for (const ws of this.clients.values()) if (ws.authRoomId === roomId) this.send(ws, { type: 'snapshot', snapshot });
  }

  broadcast(nowMs = Date.now()) {
    if (nowMs - this.lastSnapshotAt < SNAPSHOT_INTERVAL_MS) return false;
    this.lastSnapshotAt = nowMs;
    const roomIds = new Set([...this.clients.values()].map(ws => ws.authRoomId).filter(Boolean));
    for (const roomId of roomIds) {
      if (!this.manager.rooms.has(roomId)) {
        for (const ws of this.clients.values()) if (ws.authRoomId === roomId) {
          this.send(ws, { type: 'room_closed' }); ws.authRoomId = null; this.clients.delete(ws.authPlayerId);
        }
      } else this.broadcastRoom(roomId);
    }
    return true;
  }

  advance(frameSeconds, nowMs = Date.now()) {
    const steps = this.manager.advance(frameSeconds, nowMs);
    this.broadcast(nowMs);
    return steps;
  }

  detach(ws) {
    const roomId = ws.authRoomId;
    if (!roomId) return false;
    const playerId = ws.authPlayerId;
    ws.authRoomId = null;
    this.clients.delete(playerId);
    const room = this.manager.rooms.get(roomId);
    const wasOwner = !!room && room.ownerId === playerId;
    this.manager.leaveRoom(roomId, playerId);
    if (wasOwner) {
      for (const other of this.clients.values()) if (other.authRoomId === roomId) {
        this.send(other, { type: 'room_closed', reason: 'owner_left' });
        other.authRoomId = null;
        this.clients.delete(other.authPlayerId);
      }
    } else this.broadcastRoom(roomId);
    return true;
  }
}

module.exports = { AuthoritativeTransport, SNAPSHOT_INTERVAL_MS };
