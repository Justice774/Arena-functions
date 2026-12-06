
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { performance } = require('node:perf_hooks');
const { WebSocketServer, WebSocket } = require('ws');
const { ArenaRoom, MAX_ROOM_PLAYERS } = require('./server/arena-room');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, 'public');
const rooms = new Map();
const MAX_PLAYERS = MAX_ROOM_PLAYERS;
const MAX_MESSAGE = 16 * 1024;
const RECONNECT_GRACE_MS = Math.max(100, Math.min(60000, Number(process.env.ARENA_RECONNECT_GRACE_MS) || 20000));

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

const { broadcastSnapshot, MAX_SNAPSHOT_BUFFERED_BYTES } = require('./server/snapshot-broadcast');
const { tickActiveRooms } = require('./server/room-scheduler');
let simulationTimer = null;
const simulationPerf = {
  windowStartedAt: performance.now(), frames: 0, maxFrameMs: 0,
  maxFrameGapMs: 0, lastFrameAt: null,
  maxRoomAdvanceMs: 0, maxBroadcastMs: 0,
  snapshotSerializationMs: 0, snapshotSendMs: 0,
  snapshotsSent: 0, snapshotsSkippedBuffered: 0,
  snapshotSerializationCount: 0, snapshotSerializedBytes: 0,
  droppedSimulationMs: 0, maxActiveRooms: 0
};

function runSimulationFrame() {
  const frameStartedAt = performance.now();
  const measure = process.env.ARENA_PERF_LOG === '1';
  const frameGapMs = measure && simulationPerf.lastFrameAt !== null
    ? frameStartedAt - simulationPerf.lastFrameAt : 0;
  if (measure) simulationPerf.lastFrameAt = frameStartedAt;
  const metrics = tickActiveRooms(rooms, frameStartedAt, (room, state) => {
    const broadcast = broadcastSnapshot(room, state, { measure });
    if (measure) {
      simulationPerf.maxBroadcastMs = Math.max(simulationPerf.maxBroadcastMs, broadcast.durationMs);
      simulationPerf.snapshotSerializationMs += broadcast.serializationMs;
      simulationPerf.snapshotSendMs += broadcast.sendMs;
      simulationPerf.snapshotsSent += broadcast.sent;
      simulationPerf.snapshotsSkippedBuffered += broadcast.skippedBuffered;
      simulationPerf.snapshotSerializationCount += broadcast.serializationCount;
      simulationPerf.snapshotSerializedBytes += broadcast.serializedBytes;
    }
  });
  if (process.env.ARENA_PERF_LOG === '1') {
    simulationPerf.frames++;
    simulationPerf.maxFrameMs = Math.max(simulationPerf.maxFrameMs, performance.now() - frameStartedAt);
    simulationPerf.maxFrameGapMs = Math.max(simulationPerf.maxFrameGapMs, frameGapMs);
    simulationPerf.maxRoomAdvanceMs = Math.max(simulationPerf.maxRoomAdvanceMs, metrics.maxRoomAdvanceMs);
    simulationPerf.droppedSimulationMs += metrics.totalDroppedMs;
    simulationPerf.maxActiveRooms = Math.max(simulationPerf.maxActiveRooms, metrics.activeRooms);
    if (performance.now() - simulationPerf.windowStartedAt >= 10000) {
      console.log('ARENA_SIM_PERF ' + JSON.stringify({
        ...simulationPerf,
        windowMs: Math.round(performance.now() - simulationPerf.windowStartedAt),
        droppedSimulationMs: Number(simulationPerf.droppedSimulationMs.toFixed(2)),
        maxFrameMs: Number(simulationPerf.maxFrameMs.toFixed(3)),
        maxRoomAdvanceMs: Number(simulationPerf.maxRoomAdvanceMs.toFixed(3)),
        maxFrameGapMs: Number(simulationPerf.maxFrameGapMs.toFixed(3)),
        maxBroadcastMs: Number(simulationPerf.maxBroadcastMs.toFixed(3)),
        snapshotSerializationMs: Number(simulationPerf.snapshotSerializationMs.toFixed(3)),
        snapshotSendMs: Number(simulationPerf.snapshotSendMs.toFixed(3))
      }));
      simulationPerf.windowStartedAt = performance.now();
      simulationPerf.frames = 0;
      simulationPerf.maxFrameMs = 0;
      simulationPerf.maxFrameGapMs = 0;
      simulationPerf.maxRoomAdvanceMs = 0;
      simulationPerf.maxBroadcastMs = 0;
      simulationPerf.snapshotSerializationMs = 0;
      simulationPerf.snapshotSendMs = 0;
      simulationPerf.snapshotsSent = 0;
      simulationPerf.snapshotsSkippedBuffered = 0;
      simulationPerf.snapshotSerializationCount = 0;
      simulationPerf.snapshotSerializedBytes = 0;
      simulationPerf.droppedSimulationMs = 0;
      simulationPerf.maxActiveRooms = 0;
    }
  }
  if (metrics.activeRooms === 0 && simulationTimer) {
    clearInterval(simulationTimer);
    simulationTimer = null;
  }
}
function ensureSimulationLoop() {
  if (simulationTimer) return;
  // Do not report the idle time between matches as a scheduler stall.
  simulationPerf.lastFrameAt = null;
  simulationTimer = setInterval(runSimulationFrame, 8);
  simulationTimer.unref();
}
function snapshot(room) {
  return [...room.clients].filter(c => c.readyState === WebSocket.OPEN)
    .map(c => ({ id: c.clientId, presence: c.presence || {} }));
}
function broadcastPeers(room) {
  const peers = snapshot(room);
  const message = JSON.stringify({ type: 'peers', peers });
  for (const client of room.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    // Presence is replaceable too: do not let an old roster queue block live inputs.
    if (client.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES) continue;
    client.send(message);
  }
}
function schedulePeerBroadcast(room) {
  if (room.broadcastTimer) return;
  room.broadcastTimer = setTimeout(() => {
    room.broadcastTimer = null;
    if (rooms.get(room.id) === room) broadcastPeers(room);
  }, 33);
}
function cancelPeerBroadcast(room) {
  if (room.broadcastTimer) clearTimeout(room.broadcastTimer);
  room.broadcastTimer = null;
}
function routeInput(room, ws, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  if (JSON.stringify(input).length > 2048) return;
  if (room.authoritative) {
    const accepted = room.game.submitInput(ws.clientId, input, performance.now());
    if (!accepted) return;
    if (Number.isSafeInteger(input.eventAck) && input.eventAck >= (ws.lastEventAck || 0) &&
        room.game.match && input.eventAck <= room.game.match.eventSeq) {
      ws.lastEventAck = input.eventAck;
    }
    return;
  }
  if (ws === room.host) return;
  send(room.host, { type:'input', id:ws.clientId, input });
}
function routeState(room, ws, state) {
  if (room.authoritative || ws !== room.host || !state || typeof state !== 'object' || Array.isArray(state)) return;
  if (JSON.stringify(state).length > 12000) return;
  for (const client of room.clients) if (client !== room.host) send(client, { type:'state', state });
}
function removeClient(ws) {
  const room = ws.room;
  if (!room) return;
  room.clients.delete(ws);
  ws.room = null;
  cancelPeerBroadcast(room);
  if (room.authoritative) {
    const preserve = !ws.intentionalLeave && typeof ws.resumeToken === 'string';
    if (preserve) {
      const reservation = { clientId: ws.clientId, token: ws.resumeToken, expiresAt: Date.now() + RECONNECT_GRACE_MS, timer: null };
      reservation.timer = setTimeout(() => {
        if (room.resumeTokens.get(reservation.token) !== reservation) return;
        room.resumeTokens.delete(reservation.token);
        room.game.removePlayer(reservation.clientId);
        if (room.clients.size === 0 && room.resumeTokens.size === 0) {
          room.game.stop();
          rooms.delete(room.id);
        }
      }, RECONNECT_GRACE_MS);
      reservation.timer.unref();
      room.resumeTokens.set(reservation.token, reservation);
    } else {
      room.game.removePlayer(ws.clientId);
    }
    if (room.host === ws) {
      const nextClient = [...room.clients].find(client => client.readyState === WebSocket.OPEN);
      const nextOwnerId = nextClient ? nextClient.clientId : null;
      if (nextOwnerId) room.game.transferOwnership(ws.clientId, nextOwnerId);
      room.host = nextClient || null;
      for (const client of room.clients) {
        client.presence = { ...(client.presence || {}), host: client === room.host };
      }
      if (nextOwnerId) for (const client of room.clients) send(client, { type: 'owner_changed', ownerId: nextOwnerId });
    }
    if (room.clients.size === 0 && room.resumeTokens.size === 0) {
      room.game.stop();
      rooms.delete(room.id);
      return;
    }
    broadcastPeers(room);
    return;
  }
  if (room.host === ws) {
    for (const client of room.clients) send(client, { type: 'room_closed' });
    rooms.delete(room.id);
    for (const client of room.clients) {
      client.room = null;
      try { client.close(1000, 'Host left'); } catch {}
    }
  } else if (rooms.has(room.id)) {
    broadcastPeers(room);
  }
  if (rooms.has(room.id) && room.clients.size === 0) rooms.delete(room.id);
}
function safeRoomName(value) {
  return typeof value === 'string' && /^arena-[a-z0-9]{5}$/.test(value);
}

const server = http.createServer((req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (req.method === 'GET' && pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    return res.end(JSON.stringify({ status: 'ok' }));
  }
  const requested = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(ROOT, requested);
  if (!file.startsWith(ROOT + path.sep) && file !== path.join(ROOT, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(file);
    const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8',
      '.css':'text/css; charset=utf-8', '.json':'application/json; charset=utf-8' };
    res.writeHead(200, { 'Content-Type': types[ext] || 'application/octet-stream',
      'X-Content-Type-Options':'nosniff', 'Referrer-Policy':'strict-origin-when-cross-origin' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE });
let shuttingDown = false;
server.on('upgrade', (req, socket, head) => {
  if (shuttingDown) {
    socket.write('HTTP/1.1 503 Service Unavailable\\r\\nConnection: close\\r\\n\\r\\n');
    socket.destroy();
    return;
  }
  if (new URL(req.url, 'http://localhost').pathname !== '/ws') {
    socket.destroy(); return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});

wss.on('connection', ws => {
  ws.clientId = crypto.randomUUID();
  ws.presence = {};
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (ws.room || !safeRoomName(msg.room) || !['host','client'].includes(msg.role)) {
        return send(ws, { type:'error', message:'Некорректный запрос комнаты' });
      }
      let room = rooms.get(msg.room);
      let resumed = false;
      if (msg.resumeToken !== undefined) {
        if (typeof msg.resumeToken !== 'string' || !/^[a-f0-9]{64}$/.test(msg.resumeToken) || !room || !room.authoritative) {
          return send(ws, { type:'error', message:'Сеанс возврата недействителен или истёк' });
        }
        const reservation = room.resumeTokens.get(msg.resumeToken);
        if (!reservation || reservation.expiresAt <= Date.now()) {
          return send(ws, { type:'error', message:'Время возврата в комнату истекло' });
        }
        clearTimeout(reservation.timer);
        room.resumeTokens.delete(msg.resumeToken);
        ws.clientId = reservation.clientId;
        resumed = true;
      } else if (msg.role === 'host') {
        if (room) return send(ws, { type:'error', message:'Комната с таким кодом уже существует' });
        const authoritative = msg.authoritative === true;
        room = {
          id:msg.room, host:ws, clients:new Set(), broadcastTimer:null, resumeTokens:new Map(),
          authoritative, game: authoritative ? new ArenaRoom({ id: msg.room, ownerId: ws.clientId }) : null,
        };
        rooms.set(msg.room, room);
      } else if (!room || (!room.authoritative && (!room.host || room.host.readyState !== WebSocket.OPEN))) {
        return send(ws, { type:'error', message:'Команда с таким кодом не найдена' });
      }
      if (room.authoritative !== (msg.authoritative === true)) {
        return send(ws, { type:'error', message:'Несовместимый режим комнаты' });
      }
      if (!resumed && room.authoritative && room.game.runtime) {
        return send(ws, { type:'error', message:'Матч уже начался. Дождись следующего.' });
      }
      if (!resumed && (room.clients.size >= MAX_PLAYERS ||
          room.authoritative && room.game.players.size >= MAX_PLAYERS)) {
        if (msg.role === 'host') rooms.delete(msg.room);
        return send(ws, { type:'error', message:'В комнате уже максимум игроков (10)' });
      }
      ws.room = room;
      ws.lastEventAck = 0;
      ws.intentionalLeave = false;
      ws.resumeToken = crypto.randomBytes(32).toString('hex');
      room.clients.add(ws);
      if (room.authoritative && !resumed && !room.game.addPlayer(ws.clientId, ws.presence)) {
        room.clients.delete(ws);
        ws.room = null;
        if (msg.role === 'host') rooms.delete(msg.room);
        return send(ws, { type:'error', message:'Не удалось добавить игрока в комнату' });
      }
      if (room.authoritative && !room.host) {
        if (room.game.ownerId !== ws.clientId) room.game.transferOwnership(room.game.ownerId, ws.clientId);
        room.host = ws;
      }
      if (room.host === ws) ws.presence = { ...ws.presence, host: true };
      const runtimePlayer = room.authoritative && room.game.runtime ? room.game.runtime.players.get(ws.clientId) : null;
      send(ws, { type:'welcome', id:ws.clientId, resumeToken:ws.resumeToken, resumed,
        lastInputSeq:runtimePlayer ? runtimePlayer.lastSeq : -1,
        inputCounters:runtimePlayer ? { q:runtimePlayer.lastQ, e:runtimePlayer.lastE, jump:runtimePlayer.lastJump } : { q:0, e:0, jump:0 },
        peers:snapshot(room), authoritative:room.authoritative===true });
      broadcastPeers(room);
      return;
    }

    const room = ws.room;
    if (!room) return;
    if (msg.type === 'latency_ping') {
      const now = performance.now();
      if (Number.isSafeInteger(msg.id) && msg.id >= 0 &&
          (ws.lastLatencyProbeAt === undefined || now - ws.lastLatencyProbeAt >= 250)) {
        ws.lastLatencyProbeAt = now;
        send(ws, { type:'latency_pong', id:msg.id });
      }
      return;
    }
    if (msg.type === 'presence' && msg.presence && typeof msg.presence === 'object') {
      // Only accept plain, bounded JSON presence objects.
      const patch = msg.presence;
      if (JSON.stringify(patch).length > 12000) return;
      ws.presence = { ...ws.presence, ...patch, host: ws === room.host };
      if (room.authoritative) room.game.updatePresence(ws.clientId, patch);
      schedulePeerBroadcast(room);
    } else if (msg.type === 'input') {
      routeInput(room, ws, msg.input);
    } else if (msg.type === 'state') {
      routeState(room, ws, msg.state);
    } else if (msg.type === 'start_match' && room.authoritative) {
      if (ws !== room.host) return send(ws, { type:'error', message:'Только владелец комнаты может начать матч' });
      const matchId = room.game.startMatch(ws.clientId, msg.settings || {});
      if (!matchId) return send(ws, { type:'error', message:'Не удалось запустить матч' });
      for (const client of room.clients) client.lastEventAck = 0;
      const initial = room.game.snapshot(performance.now());
      broadcastSnapshot(room, initial);
      ensureSimulationLoop();
    } else if (msg.type === 'leave') {
      ws.intentionalLeave = true;
      for (const [token, reservation] of room.resumeTokens || []) {
        if (reservation.clientId === ws.clientId) { clearTimeout(reservation.timer); room.resumeTokens.delete(token); }
      }
      removeClient(ws);
      try { ws.close(1000, 'Left room'); } catch {}
    }
  });
  ws.on('close', () => removeClient(ws));
  ws.on('error', () => removeClient(ws));
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false;
    ws.ping();
  }
}, 30000).unref();

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Arena server shutting down (${signal})`);
  if (simulationTimer) {
    clearInterval(simulationTimer);
    simulationTimer = null;
  }
  server.close();
  for (const ws of wss.clients) {
    try {
      if (ws.readyState === WebSocket.OPEN) ws.close(1012, 'Server restarting');
      else ws.terminate();
    } catch { try { ws.terminate(); } catch {} }
  }
  const forceTimer = setTimeout(() => {
    for (const ws of wss.clients) {
      try { ws.terminate(); } catch {}
    }
    process.exit(0);
  }, 5000);
  forceTimer.unref();
  wss.close(() => {
    clearTimeout(forceTimer);
    console.log('Arena WebSocket clients closed');
  });
}

process.once('SIGTERM', () => shutdown('SIGTERM'));
process.once('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Arena server listening on ${PORT}`);
});
