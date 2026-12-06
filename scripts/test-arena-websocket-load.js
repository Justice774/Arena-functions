'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
let WebSocket;
try { WebSocket = require('ws'); }
catch {
  console.log('SKIP: WebSocket load test requires npm install (ws dependency)');
  process.exit(0);
}

const ROOM_COUNT = 10;
const PLAYERS_PER_ROOM = 10;
const RUN_MS = 2500;
const INPUT_INTERVAL_MS = 16;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function freePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function waitHttp(port, child) {
  const until = Date.now() + 7000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error('server exited early: ' + child.exitCode);
    try {
      await new Promise((resolve, reject) => {
        const req = http.get({ hostname: '127.0.0.1', port, path: '/' }, res => {
          res.resume();
          res.statusCode === 200 ? resolve() : reject(new Error('HTTP ' + res.statusCode));
        });
        req.setTimeout(500, () => req.destroy(new Error('HTTP probe timeout')));
        req.on('error', reject);
      });
      return;
    } catch { await delay(40); }
  }
  throw new Error('server did not become ready');
}

async function connect(port) {
  const ws = new WebSocket('ws://127.0.0.1:' + port + '/ws');
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  return ws;
}

function waitFor(ws, predicate, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timed out waiting for expected WebSocket message'));
    }, timeoutMs);
    const onMessage = raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('socket closed before expected message'));
    };
    function cleanup() {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('close', onClose);
    }
    ws.on('message', onMessage);
    ws.on('close', onClose);
  });
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * p) - 1)];
}

(async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), ARENA_RECONNECT_GRACE_MS: '500' },
    stdio: 'ignore'
  });
  const sockets = [];
  const clients = [];
  const roomOwners = [];
  try {
    await waitHttp(port, child);

    // Ten independent rooms, each at the advertised ten-human-player limit.
    for (let roomIndex = 0; roomIndex < ROOM_COUNT; roomIndex++) {
      const roomId = 'arena-' + roomIndex.toString(36).padStart(5, '0');
      const roomClients = [];
      for (let playerIndex = 0; playerIndex < PLAYERS_PER_ROOM; playerIndex++) {
        const ws = await connect(port);
        sockets.push(ws);
        const welcomePromise = waitFor(ws, m => m.type === 'welcome');
        ws.send(JSON.stringify({
          type: 'join', room: roomId,
          role: playerIndex === 0 ? 'host' : 'client',
          authoritative: true
        }));
        const welcome = await welcomePromise;
        const client = {
          ws, roomId, id: welcome.id, seq: 0, serverTime: 0,
          snapshots: 0, lastTick: -1, maxTickGap: 0,
          lastSnapshotAt: null, snapshotGaps: [], bytesReceived: 0,
          maxClientInputBufferedBytes: 0, maxAck: -1
        };
        ws.on('message', raw => {
          let message;
          try { message = JSON.parse(raw.toString()); } catch { return; }
          if (message.type !== 'server_state' || !message.snapshot) return;
          const now = performance.now();
          const snap = message.snapshot;
          client.snapshots++;
          client.bytesReceived += Buffer.byteLength(raw);
          client.serverTime = snap.serverTime;
          if (client.lastSnapshotAt !== null) client.snapshotGaps.push(now - client.lastSnapshotAt);
          client.lastSnapshotAt = now;
          if (client.lastTick >= 0) client.maxTickGap = Math.max(client.maxTickGap, snap.tick - client.lastTick);
          client.lastTick = snap.tick;
          const player = snap.players && snap.players.find(p => p.id === client.id);
          if (player) client.maxAck = Math.max(client.maxAck, player.lastInputSeq);
          client.maxClientInputBufferedBytes = Math.max(client.maxClientInputBufferedBytes, ws.bufferedAmount);
        });
        roomClients.push(client);
        clients.push(client);
      }
      roomOwners.push(roomClients[0]);
    }

    assert.equal(clients.length, ROOM_COUNT * PLAYERS_PER_ROOM);
    for (const owner of roomOwners) {
      owner.ws.send(JSON.stringify({
        type: 'start_match',
        settings: { mode: 'time', timeLimit: 60, bots: [] }
      }));
    }

    // Wait until every participant has received at least one full authoritative state.
    await Promise.all(clients.map(client => waitFor(client.ws, m =>
      m.type === 'server_state' && m.snapshot &&
      m.snapshot.state && m.snapshot.state.matchId)));

    const startedAt = performance.now();
    const inputTimer = setInterval(() => {
      for (const client of clients) {
        if (client.ws.readyState !== WebSocket.OPEN) continue;
        client.seq++;
        client.ws.send(JSON.stringify({
          type: 'input',
          input: {
            seq: client.seq,
            serverTime: client.serverTime,
            mx: (client.seq % 3 - 1) * 0.35,
            mz: 0.15,
            aiming: false, fire: false,
            aim: { x: 0, y: 0, z: 0 },
            q: 0, e: 0, jump: 0
          }
        }));
      }
    }, INPUT_INTERVAL_MS);

    await delay(RUN_MS);
    clearInterval(inputTimer);
    // Allow final input acknowledgements and snapshots to traverse the real sockets.
    await delay(500);
    const elapsedMs = performance.now() - startedAt;

    const snapshotCounts = clients.map(c => c.snapshots);
    const inputAcks = clients.map(c => c.maxAck);
    const snapshotGaps = clients.flatMap(c => c.snapshotGaps);
    const totalBytes = clients.reduce((sum, c) => sum + c.bytesReceived, 0);
    const maxClientInputBufferedBytes = Math.max(...clients.map(c => c.maxClientInputBufferedBytes));
    const minSnapshots = Math.min(...snapshotCounts);
    const minAck = Math.min(...inputAcks);
    const totalSnapshots = snapshotCounts.reduce((sum, n) => sum + n, 0);
    const mbPerSecond = totalBytes / (1024 * 1024) / (elapsedMs / 1000);
    const p95SnapshotGapMs = percentile(snapshotGaps, 0.95);
    const maxSnapshotGapMs = snapshotGaps.length ? Math.max(...snapshotGaps) : 0;

    console.log('WEBSOCKET MULTIROOM LOAD: ' + JSON.stringify({
      rooms: ROOM_COUNT,
      humanPlayers: clients.length,
      runMs: Number(elapsedMs.toFixed(1)),
      totalSnapshots: totalSnapshots,
      minSnapshotsPerClient: minSnapshots,
      minAcknowledgedInputSeq: minAck,
      receivedMiB: Number((totalBytes / 1024 / 1024).toFixed(2)),
      aggregateMiBPerSecond: Number(mbPerSecond.toFixed(2)),
      p95SnapshotGapMs: Number(p95SnapshotGapMs.toFixed(2)),
      maxSnapshotGapMs: Number(maxSnapshotGapMs.toFixed(2)),
      maxClientInputBufferedBytes: maxClientInputBufferedBytes
    }));

    assert.ok(minSnapshots >= 20,
      'every client should receive regular authoritative snapshots under multi-room load');
    assert.ok(minAck >= 20,
      'every client input should be accepted and acknowledged by the authoritative server');
    assert.ok(maxClientInputBufferedBytes < 256 * 1024,
      'healthy localhost clients should not accumulate a large WebSocket send backlog');
    assert.ok(totalSnapshots >= clients.length * 20,
      'aggregate snapshot delivery should remain active across all rooms');

    console.log('PASS: real WebSocket server handled 10 rooms x 10 players with concurrent input and snapshot delivery');
  } finally {
    for (const ws of sockets) {
      try { ws.terminate(); } catch {}
    }
    child.kill('SIGTERM');
    await delay(50);
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
