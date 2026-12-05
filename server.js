
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, 'public');
const rooms = new Map();
const MAX_PLAYERS = 8;
const MAX_MESSAGE = 16 * 1024;

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function snapshot(room) {
  return [...room.clients].filter(c => c.readyState === WebSocket.OPEN)
    .map(c => ({ id: c.clientId, updatedAt: c.presenceUpdatedAt || 0, presence: c.presence || {} }));
}
function broadcastPeers(room) {
  const peers = snapshot(room);
  for (const client of room.clients) send(client, { type: 'peers', peers });
}
// Presence carries both player input and host snapshots. Coalesce bursts so a
// high-refresh-rate browser cannot make the relay rebroadcast 60-144 times/s.
function scheduleBroadcastPeers(room) {
  if (room.broadcastTimer) return;
  room.broadcastTimer = setTimeout(() => {
    room.broadcastTimer = null;
    if (rooms.get(room.id) === room) broadcastPeers(room);
  }, 33);
}
function removeClient(ws) {
  const room = ws.room;
  if (!room) return;
  room.clients.delete(ws);
  ws.room = null;
  if (room.host === ws) {
    if (room.broadcastTimer) clearTimeout(room.broadcastTimer);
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
        room = { id:msg.room, host:ws, clients:new Set(), broadcastTimer:null };
        rooms.set(msg.room, room);
      } else if (!room || !room.host || room.host.readyState !== WebSocket.OPEN) {
        return send(ws, { type:'error', message:'Команда с таким кодом не найдена' });
      }
      if (room.clients.size >= MAX_PLAYERS) {
        if (msg.role === 'host') rooms.delete(msg.room);
        return send(ws, { type:'error', message:'В комнате уже максимум игроков (8)' });
      }
      ws.room = room;
      ws.role = msg.role;
      room.clients.add(ws);
      send(ws, { type:'welcome', id:ws.clientId, peers:snapshot(room) });
      broadcastPeers(room);
      return;
    }

    const room = ws.room;
    if (!room) return;
    if (msg.type === 'presence' && msg.presence && typeof msg.presence === 'object') {
      // Only accept plain, bounded JSON presence objects.
      const incoming = msg.presence;
      const patch = {};
      for (const key of ['nick', 'kind', 'inp', 'g']) {
        if (Object.prototype.hasOwnProperty.call(incoming, key)) patch[key] = incoming[key];
      }
      // A guest may submit controls, but only the room creator may publish
      // authoritative match snapshots. Never trust a client-supplied host flag.
      if (ws.role === 'host') { delete patch.inp; patch.host = true; }
      else { delete patch.g; patch.host = false; }
      if (JSON.stringify(patch).length > 12000) return;
      ws.presence = { ...ws.presence, ...patch };
      ws.presenceUpdatedAt = Date.now();
      scheduleBroadcastPeers(room);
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
