'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const WebSocket = require('ws');

function waitForMessage(ws, predicate, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      ws.off('error', onError);
      reject(new Error('timed out waiting for WebSocket message'));
    }, timeout);
    const finish = (fn, value) => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      ws.off('error', onError);
      fn(value);
    };
    const onMessage = raw => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch { return; }
      if (predicate(message)) finish(resolve, message);
    };
    const onError = error => finish(reject, error);
    ws.on('message', onMessage);
    ws.once('error', onError);
  });
}

async function freePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  return port;
}

test('HTTP server safely serves root and rejects a double-slash path', { timeout: 12000 }, async t => {
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    env: { ...process.env, PORT: String(port), ALLOWED_ORIGINS: 'http://allowed.example', UNJOINED_TIMEOUT_MS: '300' },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', chunk => { stderr += chunk; });
  t.after(() => {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  });

  let host;
  let guest;
  let invalid;
  let idle;
  let forbidden;
  t.after(() => { host?.close(); guest?.close(); invalid?.close(); idle?.close(); forbidden?.close(); });

  const base = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) throw new Error(`server exited early: ${stderr}`);
    try {
      const response = await fetch(base + '/');
      if (response.status === 200) { ready = true; break; }
    } catch {}
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(ready, true, `server did not start: ${stderr}`);

  const root = await fetch(base + '/');
  assert.equal(root.status, 200);
  assert.match(await root.text(), /<!DOCTYPE html>/i);

  const malformed = await fetch(base + '//');
  assert.equal(malformed.status, 400);
  assert.equal(await malformed.text(), 'Bad Request');

  const wsUrl = `ws://127.0.0.1:${port}/ws`;
  forbidden = new WebSocket(wsUrl, { origin: 'https://untrusted.example' });
  const forbiddenStatus = await new Promise(resolve => forbidden.once('unexpected-response', (_request, response) => resolve(response.statusCode)));
  assert.equal(forbiddenStatus, 403, 'unlisted browser origins should be rejected during upgrade');

  const wsOptions = { origin: 'http://allowed.example' };
  host = new WebSocket(wsUrl, wsOptions);
  const hostWelcome = waitForMessage(host, message => message.type === 'welcome');
  await new Promise((resolve, reject) => {
    host.once('open', resolve);
    host.once('error', reject);
  });
  host.send(JSON.stringify({ type: 'join', room: 'arena-abcde', role: 'host' }));
  assert.equal((await hostWelcome).type, 'welcome');

  guest = new WebSocket(wsUrl, wsOptions);
  const guestWelcome = waitForMessage(guest, message => message.type === 'welcome');
  await new Promise((resolve, reject) => {
    guest.once('open', resolve);
    guest.once('error', reject);
  });
  guest.send(JSON.stringify({ type: 'join', room: 'arena-abcde', role: 'client' }));
  assert.equal((await guestWelcome).type, 'welcome');

  const hostPresence = waitForMessage(guest, message =>
    message.type === 'peers' && message.peers.some(peer => peer.presence.host === true));
  host.send(JSON.stringify({ type: 'presence', presence: { nick: 'Host', kind: 'root2' } }));
  await hostPresence;

  const guestInput = { m: 'match-1', mx: 1, mz: 0, a: 1, f: 0,
    x: 2, y: 0, z: -2, q: 0, e: 0, j: 1 };
  const relayedInput = waitForMessage(host, message =>
    message.type === 'peers' && message.peers.some(peer =>
      peer.presence.nick === 'Guest' && peer.inputSeq === 1 && peer.presence.host === false));
  guest.send(JSON.stringify({ type: 'presence', presence: {
    nick: 'Guest', kind: 'root2', host: true, inp: guestInput
  } }));
  const peers = await relayedInput;
  const relayedGuest = peers.peers.find(peer => peer.presence.nick === 'Guest');
  assert.deepEqual(relayedGuest.presence.inp, guestInput);
  assert.equal(relayedGuest.presence.host, false);
  assert.equal(relayedGuest.inputSeq, 1);

  const guestClosed = new Promise(resolve => guest.once('close', code => resolve(code)));
  for (let i = 0; i < 140; i++) {
    guest.send(JSON.stringify({ type: 'presence', presence: { nick: 'Guest', kind: 'root2' } }));
  }
  assert.equal(await guestClosed, 1008, 'excessive message rates should close the client connection');

  invalid = new WebSocket(wsUrl, wsOptions);
  await new Promise((resolve, reject) => {
    invalid.once('open', resolve);
    invalid.once('error', reject);
  });
  const invalidClosed = new Promise(resolve => invalid.once('close', code => resolve(code)));
  invalid.send(JSON.stringify({ type: 'join', room: 'not-a-room', role: 'client' }));
  assert.equal(await invalidClosed, 1008, 'invalid join attempts should not leave idle sockets open');

  idle = new WebSocket(wsUrl, wsOptions);
  await new Promise((resolve, reject) => { idle.once('open', resolve); idle.once('error', reject); });
  const idleClosed = new Promise(resolve => idle.once('close', code => resolve(code)));
  assert.equal(await idleClosed, 1008, 'connections that never join a room should be closed after the configured timeout');
});
