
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

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}

// State snapshots are replaceable: a newer snapshot contains the current world.
// Serialize once per tick and never queue obsolete snapshots for a slow client.
const MAX_SNAPSHOT_BUFFERED_BYTES = 256 * 1024;
function broadcastSnapshot(room, snapshot) {
  let sharedMessage = null;
  const allEvents = snapshot && snapshot.state && Array.isArray(snapshot.state.events)
    ? snapshot.state.events : [];
  for (const client of room.clients) {
    if (client.readyState !== WebSocket.OPEN) continue;
    if (client.bufferedAmount > MAX_SNAPSHOT_BUFFERED_BYTES) continue;
    const ack = Number.isSafeInteger(client.lastEventAck) ? client.lastEventAck : 0;
    const pendingEvents = allEvents.filter(event => event.seq > ack);
    let message;
    if (pendingEvents.length === allEvents.length) {
      if (sharedMessage === null) sharedMessage = JSON.stringify({ type:'server_state', snapshot });
      message = sharedMessage;
    } else {
      const clientSnapshot = { ...snapshot, state: { ...snapshot.state, events: pendingEvents } };
      message = JSON.stringify({ type:'server_state', snapshot:clientSnapshot });
    }
    client.send(message);
  }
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
    room.game.removePlayer(ws.clientId);
    if (room.clients.size === 0) {
      if (room.tickTimer) clearInterval(room.tickTimer);
      room.tickTimer = null;
      room.game.stop();
      rooms.delete(room.id);
      return;
    }
    if (room.host === ws) {
      const nextOwnerId = room.game.ownerId;
      room.host = [...room.clients].find(client => client.clientId === nextOwnerId) || null;
      for (const client of room.clients) {
        client.presence = { ...(client.presence || {}), host: client === room.host };
      }
      for (const client of room.clients) send(client, { type: 'owner_changed', ownerId: nextOwnerId });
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
server.on('upgrade', (req, socket, head) => {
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
      if (msg.role === 'host') {
        if (room) return send(ws, { type:'error', message:'Комната с таким кодом уже существует' });
        const authoritative = msg.authoritative === true;
        room = {
          id:msg.room, host:ws, clients:new Set(), broadcastTimer:null,
          authoritative, game: authoritative ? new ArenaRoom({ id: msg.room, ownerId: ws.clientId }) : null,
          tickTimer:null
        };
        rooms.set(msg.room, room);
      } else if (!room || !room.host || room.host.readyState !== WebSocket.OPEN) {
        return send(ws, { type:'error', message:'Команда с таким кодом не найдена' });
      }
      if (room.authoritative !== (msg.authoritative === true)) {
        return send(ws, { type:'error', message:'Несовместимый режим комнаты' });
      }
      if (room.authoritative && room.game.runtime) {
        return send(ws, { type:'error', message:'Матч уже начался. Дождись следующего.' });
      }
      if (room.clients.size >= MAX_PLAYERS) {
        if (msg.role === 'host') rooms.delete(msg.room);
        return send(ws, { type:'error', message:'В комнате уже максимум игроков (10)' });
      }
      ws.room = room;
      ws.lastEventAck = 0;
      room.clients.add(ws);
      if (room.authoritative && !room.game.addPlayer(ws.clientId, ws.presence)) {
        room.clients.delete(ws);
        ws.room = null;
        if (msg.role === 'host') rooms.delete(msg.room);
        return send(ws, { type:'error', message:'Не удалось добавить игрока в комнату' });
      }
      send(ws, { type:'welcome', id:ws.clientId, peers:snapshot(room), authoritative:room.authoritative===true });
      broadcastPeers(room);
      return;
    }

    const room = ws.room;
    if (!room) return;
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
      if (room.tickTimer) clearInterval(room.tickTimer);
      room.tickTimer = setInterval(() => {
        if (!rooms.has(room.id) || !room.game || !room.game.runtime) return;
        const result = room.game.advance(performance.now());
        if (result.snapshot) {
          broadcastSnapshot(room, result.snapshot);
          if (result.snapshot.state && result.snapshot.state.finished) {
            clearInterval(room.tickTimer);
            room.tickTimer = null;
          }
        }
      }, 8);
      room.tickTimer.unref();
      const initial = room.game.snapshot(performance.now());
      broadcastSnapshot(room, initial);
    } else if (msg.type === 'leave') {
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

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Arena server listening on ${PORT}`);
});
