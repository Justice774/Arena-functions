
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { performance } = require('perf_hooks');
const { WebSocketServer, WebSocket } = require('ws');
const { validatePresence, safePathname } = require('./protocol');
const { AuthoritativeRoomManager } = require('./src/authoritative-rooms');
const { AuthoritativeTransport } = require('./src/authoritative-transport');

const PORT = Number(process.env.PORT || 3000);
const ROOT = path.join(__dirname, 'public');
const rooms = new Map();
const authoritativeManager = new AuthoritativeRoomManager();
const authoritativeTransport = new AuthoritativeTransport(authoritativeManager);
const MAX_PLAYERS = 8;
const MAX_MESSAGE = 16 * 1024;
const MAX_CONNECTIONS = 300;
const MAX_ROOMS = 200;
const MESSAGE_RATE_PER_SECOND = 60;
const MESSAGE_BURST = 120;
const UNJOINED_TIMEOUT_MS = Math.max(100, Number(process.env.UNJOINED_TIMEOUT_MS || 10000));
const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS || '').split(',').map(origin => origin.trim()).filter(Boolean));

function send(ws, data) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data));
}
function consumeMessageToken(ws, now = Date.now()) {
  const bucket = ws.messageBucket;
  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(MESSAGE_BURST, bucket.tokens + elapsed * MESSAGE_RATE_PER_SECOND / 1000);
  bucket.updatedAt = now;
  if (bucket.tokens < 1) return false;
  bucket.tokens -= 1;
  return true;
}
function snapshot(room) {
  return [...room.clients].filter(c => c.readyState === WebSocket.OPEN)
    .map(c => ({ id: c.clientId, updatedAt: c.presenceUpdatedAt || 0, inputSeq: c.inputSeq || 0, presence: c.presence || {} }));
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
  const pathname = safePathname(req.url);
  if (!pathname) { res.writeHead(400); return res.end('Bad Request'); }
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
  if (!['/ws', '/ws/v2'].includes(safePathname(req.url))) {
    socket.destroy(); return;
  }
  const origin = req.headers.origin;
  if (ALLOWED_ORIGINS.size && (!origin || !ALLOWED_ORIGINS.has(origin))) {
    socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    socket.destroy(); return;
  }
  if (wss.clients.size >= MAX_CONNECTIONS) {
    socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
    socket.destroy(); return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
});

wss.on('connection', (ws, req) => {
  ws.messageBucket = { tokens: MESSAGE_BURST, updatedAt: Date.now() };
  ws.joinTimer = setTimeout(() => {
    if (!ws.room && !ws.authRoomId && ws.readyState === WebSocket.OPEN) ws.close(1008, 'Join required');
  }, UNJOINED_TIMEOUT_MS).unref();
  ws.clientId = crypto.randomUUID();
  ws.presence = {};
  ws.inputSeq = 0;
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  if (safePathname(req.url) === '/ws/v2') {
    ws.on('message', () => {
      if (!consumeMessageToken(ws)) ws.close(1008, 'Rate limit exceeded');
    });
    authoritativeTransport.handle(ws);
    return;
  }
  ws.on('message', raw => {
    if (!consumeMessageToken(ws)) { ws.close(1008, 'Rate limit exceeded'); return; }
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      if (ws.room || !safeRoomName(msg.room) || !['host','client'].includes(msg.role)) {
        send(ws, { type:'error', message:'Некорректный запрос комнаты' });
        ws.close(1008, 'Invalid join'); return;
      }
      let room = rooms.get(msg.room);
      if (msg.role === 'host') {
        if (room) { send(ws, { type:'error', message:'Комната с таким кодом уже существует' }); ws.close(1008, 'Room exists'); return; }
        if (rooms.size >= MAX_ROOMS) { send(ws, { type:'error', message:'Сервер перегружен. Попробуй позже.' }); ws.close(1013, 'Room capacity'); return; }
        room = { id:msg.room, host:ws, clients:new Set(), broadcastTimer:null };
        rooms.set(msg.room, room);
      } else if (!room || !room.host || room.host.readyState !== WebSocket.OPEN) {
        send(ws, { type:'error', message:'Команда с таким кодом не найдена' });
        ws.close(1008, 'Room not found'); return;
      }
      if (room.clients.size >= MAX_PLAYERS) {
        send(ws, { type:'error', message:'В комнате уже максимум игроков (8)' });
        ws.close(1008, 'Room full'); return;
      }
      clearTimeout(ws.joinTimer);ws.joinTimer=null;
      ws.room = room;
      ws.role = msg.role;
      room.clients.add(ws);
      send(ws, { type:'welcome', id:ws.clientId, peers:snapshot(room) });
      broadcastPeers(room);
      return;
    }

    const room = ws.room;
    if (!room) return;
    if (msg.type === 'presence') {
      const patch = validatePresence(msg.presence, ws.role);
      if (!patch) return;
      if (Object.prototype.hasOwnProperty.call(patch, 'inp')) ws.inputSeq++;
      ws.presence = { ...ws.presence, ...patch };
      ws.presenceUpdatedAt = Date.now();
      scheduleBroadcastPeers(room);
    } else if (msg.type === 'leave') {
      removeClient(ws);
      try { ws.close(1000, 'Left room'); } catch {}
    }
  });
  ws.on('close', () => { clearTimeout(ws.joinTimer); removeClient(ws); });
  ws.on('error', () => { clearTimeout(ws.joinTimer); removeClient(ws); });
});

let lastSimulationTime = performance.now();
setInterval(() => {
  const now = performance.now();
  const elapsedSeconds = Math.max(0, (now - lastSimulationTime) / 1000);
  lastSimulationTime = now;
  authoritativeTransport.advance(elapsedSeconds, Date.now());
}, 1000 / 60).unref();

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
