'use strict';

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const http = require('node:http');
let WebSocket;
try { WebSocket = require('ws'); }
catch {
  console.log('SKIP: WebSocket integration test requires npm install (ws dependency)');
  process.exit(0);
}
const path = require('node:path');

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
let waitForSequence = 0;
function waitFor(ws, predicate, timeoutMs = 4000) {
  const sequence = ++waitForSequence;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('timed out waiting for WebSocket message #' + sequence));
    }, timeoutMs);
    const onMessage = raw => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }
      if (!predicate(msg)) return;
      cleanup();
      resolve(msg);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('WebSocket closed before expected message'));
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
function send(ws, value) {
  if (ws.readyState !== WebSocket.OPEN) throw new Error('test WebSocket is not open');
  ws.send(JSON.stringify(value));
}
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
  const until = Date.now() + 5000;
  while (Date.now() < until) {
    if (child.exitCode !== null) throw new Error('server process exited early: ' + child.exitCode);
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
    } catch { await delay(50); }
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

(async () => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), ARENA_RECONNECT_GRACE_MS: '500' },
    stdio: 'ignore'
  });
  const sockets = [];
  try {
    await waitHttp(port, child);
    const health = await new Promise((resolve, reject) => {
      http.get({ hostname: '127.0.0.1', port, path: '/healthz' }, res => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', chunk => body += chunk);
        res.on('end', () => resolve({ statusCode: res.statusCode, body }));
      }).on('error', reject);
    });
    assert.equal(health.statusCode, 200, 'Render health endpoint returns HTTP 200');
    assert.deepEqual(JSON.parse(health.body), { status: 'ok' },
      'health endpoint returns a minimal readiness response');
    const host = await connect(port); sockets.push(host);
    const room = 'arena-' + Math.random().toString(36).slice(2, 7).padEnd(5, 'a').slice(0, 5);
    const hostWelcome = waitFor(host, m => m.type === 'welcome');
    send(host, { type: 'join', room, role: 'host', authoritative: true });
    const h = await hostWelcome;
    assert.equal(h.authoritative, true);
    const latencyPong = waitFor(host, m => m.type === 'latency_pong' && m.id === 12345);
    send(host, { type: 'latency_ping', id: 12345 });
    assert.equal((await latencyPong).id, 12345, 'server responds to per-client RTT probes');
    const rateLimitedPing = waitFor(host, m => m.type === 'latency_pong' && m.id === 12346, 150).then(() => false, () => true);
    send(host, { type: 'latency_ping', id: 12346 });
    assert.equal(await rateLimitedPing, true, 'server rate-limits excessive RTT probes');
    const ignoredPing = waitFor(host, m => m.type === 'latency_pong' && m.id === -1, 150).then(() => false, () => true);
    send(host, { type: 'latency_ping', id: -1 });
    assert.equal(await ignoredPing, true, 'server ignores invalid latency probe identifiers');

    const guest = await connect(port); sockets.push(guest);
    const guestWelcome = waitFor(guest, m => m.type === 'welcome');
    send(guest, { type: 'join', room, role: 'client', authoritative: true });
    const g = await guestWelcome;
    assert.equal(g.authoritative, true);

    // Exercise the real WebSocket room boundary at its advertised 10-player capacity.
    const extras = [];
    for (let i = 0; i < 8; i++) {
      const ws = await connect(port); sockets.push(ws);
      const welcome = waitFor(ws, m => m.type === 'welcome');
      send(ws, { type: 'join', room, role: 'client', authoritative: true });
      const joined = await welcome;
      assert.equal(joined.authoritative, true);
      extras.push({ ws, id: joined.id, resumeToken: joined.resumeToken });
    }
    const overflow = await connect(port); sockets.push(overflow);
    const fullRoomError = waitFor(overflow, m => m.type === 'error');
    send(overflow, { type: 'join', room, role: 'client', authoritative: true });
    assert.match((await fullRoomError).message, /максимум игроков \(10\)/,
      'an eleventh WebSocket client is rejected before the match starts');

    send(host, { type: 'presence', presence: { nick: 'Host', kind: 'exp' } });
    send(guest, { type: 'presence', presence: { nick: 'Guest', kind: 'sin' } });

    const firstSnapshot = waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId);
    send(host, { type: 'start_match', settings: { mode: 'time', timeLimit: 2, bots: [] } });
    const first = await firstSnapshot;
    const matchId = first.snapshot.state.matchId;
    assert.equal(first.snapshot.state.fighters.length, 10,
      'server creates all ten human fighters without a browser host simulation');
    assert.equal(first.snapshot.players.length, 10,
      'authoritative snapshots include all ten connected players');

    const guestFighter = first.snapshot.state.fighters.find(f => f.clientId === g.id);
    assert.ok(guestFighter, 'snapshot maps a player connection to its server fighter');
    send(host, { type: 'input', input: { seq: 1, mx: 0.2, mz: 0, q: 0, e: 0, jump: 0 } });
    for (let i = 0; i < extras.length; i++) {
      send(extras[i].ws, { type: 'input', input: { seq: 1, mx: 0.2, mz: 0, q: 0, e: 0, jump: 0 } });
    }
    send(guest, { type: 'input', input: {
      seq: 1, eventAck: 0, mx: 0, mz: 0, aiming: true, fire: true,
      aim: { x: guestFighter.x + 10, y: guestFighter.y, z: guestFighter.z },
      q: 0, e: 0, jump: 0
    } });
    const inputApplied = await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.tick > first.snapshot.tick &&
      m.snapshot.state.events.some(event => event.fighterId === g.id) &&
      m.snapshot.players.every(player => player.lastInputSeq === 1));
    const updatedGuest = inputApplied.snapshot.state.fighters.find(f => f.clientId === g.id);
    assert.ok(Math.abs(Math.atan2(Math.sin(updatedGuest.face - Math.PI / 2),
      Math.cos(updatedGuest.face - Math.PI / 2))) < 0.1,
      'server applies the participant input to its own fighter state');
    assert.equal(inputApplied.snapshot.players.find(p => p.id === g.id).lastInputSeq, 1,
      'WebSocket snapshot acknowledges the guest input sequence');
    const firedEvent = inputApplied.snapshot.state.events.find(event => event.fighterId === g.id);
    assert.ok(firedEvent && firedEvent.seq > 0, 'server combat event reaches the guest');
    send(guest, { type: 'input', input: {
      seq: 1, eventAck: firedEvent.seq, mx: 0, mz: 0, aiming: false, fire: false,
      q: 0, e: 0, jump: 0
    } });
    const duplicatePacket = await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.tick > inputApplied.snapshot.tick);
    assert.ok(duplicatePacket.snapshot.state.events.some(event => event.seq === firedEvent.seq),
      'an invalid duplicate input cannot acknowledge an event the guest has not accepted');
    send(guest, { type: 'input', input: {
      seq: 2, eventAck: firedEvent.seq, mx: 0, mz: 0, aiming: false, fire: false,
      q: 0, e: 0, jump: 0
    } });
    const acknowledgedEvents = await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.tick > duplicatePacket.snapshot.tick &&
      m.snapshot.players.find(p => p.id === g.id).lastInputSeq === 2);
    assert.ok(!acknowledgedEvents.snapshot.state.events.some(event => event.seq <= firedEvent.seq),
      'server stops replaying combat events after the guest acknowledges them');

    // A client-supplied world snapshot is ignored; the server keeps ticking its own state.
    send(host, { type: 'state', state: { forged: true, fighters: [], tick: 999999 } });
    const later = await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.tick > first.snapshot.tick);
    assert.ok(later.snapshot.tick > first.snapshot.tick);
    assert.equal(later.snapshot.state.forged, undefined,
      'client state packets cannot overwrite authoritative server state');

    // A dropped participant can resume the same server-side fighter during the grace window.
    const dropped = extras[0];
    dropped.ws.close();
    await delay(60);
    const restored = await connect(port); sockets.push(restored);
    const restoredWelcome = waitFor(restored, m => m.type === 'welcome');
    send(restored, { type: 'join', room, role: 'client', authoritative: true, resumeToken: dropped.resumeToken });
    const restoredInfo = await restoredWelcome;
    assert.equal(restoredInfo.resumed, true);
    assert.equal(restoredInfo.id, dropped.id, 'resume keeps the original server player id');
    assert.equal(restoredInfo.lastInputSeq, 1, 'resume returns the input sequence acknowledgement');
    assert.equal(restoredInfo.inputCounters.q, 0, 'resume restores ability edge counters');
    const resumedState = await waitFor(restored, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.players.some(p => p.id === dropped.id && p.lastInputSeq === 1));
    assert.equal(resumedState.snapshot.state.fighters.filter(f => f.clientId === dropped.id).length, 1,
      'resume does not create a duplicate fighter');
    send(restored, { type: 'input', input: { seq: 2, mx: 0.3, mz: 0, q: 0, e: 0, jump: 0 } });
    const resumedInput = await waitFor(restored, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.players.find(p => p.id === dropped.id && p.lastInputSeq === 2));
    assert.ok(resumedInput.snapshot.tick > resumedState.snapshot.tick,
      'resumed player can control the original fighter');

    // Resume credentials are single-use and rotate after every successful recovery.
    assert.match(restoredInfo.resumeToken, /^[a-f0-9]{64}$/,
      'successful resume issues a fresh 256-bit token');
    const replaySocket = await connect(port); sockets.push(replaySocket);
    const replayError = waitFor(replaySocket, m => m.type === 'error');
    send(replaySocket, { type: 'join', room, role: 'client', authoritative: true,
      resumeToken: dropped.resumeToken });
    assert.match((await replayError).message, /недействителен|истекло/,
      'the consumed pre-resume token cannot be replayed');

    // A second disconnect must be recoverable only with the newly rotated token.
    restored.close();
    await delay(60);
    const restoredAgain = await connect(port); sockets.push(restoredAgain);
    const restoredAgainWelcome = waitFor(restoredAgain, m => m.type === 'welcome');
    send(restoredAgain, { type: 'join', room, role: 'client', authoritative: true,
      resumeToken: restoredInfo.resumeToken });
    const restoredAgainInfo = await restoredAgainWelcome;
    assert.equal(restoredAgainInfo.resumed, true);
    assert.equal(restoredAgainInfo.id, dropped.id,
      'rotated token recovers the same fighter after a second disconnect');
    assert.equal(restoredAgainInfo.lastInputSeq, 2,
      'the acknowledged input sequence survives repeated reconnects');

    // Explicitly leaving invalidates the session; an expired reservation cannot be reclaimed.
    const expiring = extras[1];
    expiring.ws.close();
    await delay(650);
    const expiredSocket = await connect(port); sockets.push(expiredSocket);
    const expiredError = waitFor(expiredSocket, m => m.type === 'error');
    send(expiredSocket, { type: 'join', room, role: 'client', authoritative: true, resumeToken: expiring.resumeToken });
    assert.match((await expiredError).message, /истекло|недействителен/,
      'an expired reconnect token cannot restore a removed player');

    const ownerChanged = waitFor(guest, m => m.type === 'owner_changed');
    host.close();
    const ownership = await ownerChanged;
    assert.equal(ownership.ownerId, g.id,
      'room ownership transfers when the original creator disconnects');

    const afterOwnerExit = await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.tick > later.snapshot.tick);
    assert.ok(afterOwnerExit.snapshot.tick > later.snapshot.tick,
      'server simulation continues after the original owner disconnects');

    await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === matchId &&
      m.snapshot.state.finished);
    const rematchSnapshot = waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId &&
      m.snapshot.state.matchId !== matchId);
    send(guest, { type: 'start_match', settings: { mode: 'time', timeLimit: 0.05, bots: [] } });
    const rematch = await rematchSnapshot;
    assert.notEqual(rematch.snapshot.state.matchId, matchId,
      'new room owner can start a fresh server match');
    const finished = await waitFor(guest, m => m.type === 'server_state' &&
      m.snapshot && m.snapshot.state && m.snapshot.state.matchId === rematch.snapshot.state.matchId &&
      m.snapshot.state.finished);
    assert.equal(finished.snapshot.state.finished, true);

    // If every socket disappears, the original owner can restore the room first.
    const offlineRoom = 'arena-' + Math.random().toString(36).slice(2, 7).padEnd(5, 'b').slice(0, 5);
    const offlineHost = await connect(port); sockets.push(offlineHost);
    const offlineHostWelcome = waitFor(offlineHost, m => m.type === 'welcome');
    send(offlineHost, { type: 'join', room: offlineRoom, role: 'host', authoritative: true });
    const offlineOwner = await offlineHostWelcome;
    const offlineGuest = await connect(port); sockets.push(offlineGuest);
    const offlineGuestWelcome = waitFor(offlineGuest, m => m.type === 'welcome');
    send(offlineGuest, { type: 'join', room: offlineRoom, role: 'client', authoritative: true });
    const offlineParticipant = await offlineGuestWelcome;
    offlineHost.close();
    offlineGuest.close();
    await delay(60);

    const ownerReturn = await connect(port); sockets.push(ownerReturn);
    const ownerReturnWelcome = waitFor(ownerReturn, m => m.type === 'welcome');
    send(ownerReturn, { type: 'join', room: offlineRoom, role: 'host', authoritative: true,
      resumeToken: offlineOwner.resumeToken });
    const ownerReturned = await ownerReturnWelcome;
    assert.equal(ownerReturned.resumed, true);
    assert.equal(ownerReturned.id, offlineOwner.id,
      'the original owner resumes its reserved identity after all sockets went offline');

    const guestReturn = await connect(port); sockets.push(guestReturn);
    const guestReturnWelcome = waitFor(guestReturn, m => m.type === 'welcome');
    send(guestReturn, { type: 'join', room: offlineRoom, role: 'client', authoritative: true,
      resumeToken: offlineParticipant.resumeToken });
    const guestReturned = await guestReturnWelcome;
    assert.equal(guestReturned.resumed, true);
    assert.equal(guestReturned.id, offlineParticipant.id,
      'the other participant can also resume after the whole room went offline');
    const ownerOnlyError = waitFor(guestReturn, m => m.type === 'error');
    send(guestReturn, { type: 'start_match', settings: { mode: 'time', timeLimit: 0.05, bots: [] } });
    assert.match((await ownerOnlyError).message, /владелец комнаты/,
      'the returning guest does not steal ownership from the restored original owner');

    // Render sends SIGTERM when replacing or maintaining an instance. The
    // server must close live WebSockets with 1012 so clients can reconnect.
    const shutdownProbe = await connect(port); sockets.push(shutdownProbe);
    const shutdownWelcome = waitFor(shutdownProbe, m => m.type === 'welcome');
    send(shutdownProbe, { type: 'join', room: 'shutdown-probe', role: 'host', authoritative: true });
    await shutdownWelcome;
    const shutdownClose = new Promise(resolve => {
      shutdownProbe.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
    });
    child.kill('SIGTERM');
    const shutdownResult = await Promise.race([
      shutdownClose,
      delay(2500).then(() => { throw new Error('server did not close WebSocket on SIGTERM'); })
    ]);
    assert.equal(shutdownResult.code, 1012, 'Render shutdown sends a restart close code to connected clients');

    console.log('PASS: WebSocket authoritative room, one-time reconnect tokens, all-offline room recovery, client-state rejection, owner handoff, continued simulation and rematch');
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
