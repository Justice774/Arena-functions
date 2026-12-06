'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

class FakeWebSocket {
  static OPEN = 1;
  static CONNECTING = 0;
  static CLOSED = 3;
  static instances = [];
  constructor(url) {
    this.url = url; this.readyState = FakeWebSocket.CONNECTING; this.bufferedAmount = 0;
    this.listeners = new Map(); this.sent = []; FakeWebSocket.instances.push(this);
  }
  addEventListener(name, fn) { const list = this.listeners.get(name) || []; list.push(fn); this.listeners.set(name, list); }
  emit(name, value = {}) { for (const fn of this.listeners.get(name) || []) fn(value); }
  open() { this.readyState = FakeWebSocket.OPEN; this.emit('open'); }
  send(raw) { this.sent.push(JSON.parse(raw)); }
  close() { this.readyState = FakeWebSocket.CLOSED; this.emit('close'); }
}
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
(async () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const start = html.indexOf('function makePeerRooms(){');
  const end = html.indexOf('\n(async()=>{', start);
  assert.ok(start >= 0 && end > start, 'room adapter is present in the game page');
  const source = html.slice(start, end);
  const storage = new Map();
  const messages = [];
  let fakeNow = 1000, intervalId = 0;
  const intervalCallbacks = new Map();
  const context = {
    location: { protocol: 'https:', host: 'arena.test' },
    window: {}, WebSocket: FakeWebSocket,
    localStorage: { getItem: key => storage.get(key) || null, setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key) },
    setTimeout, clearTimeout,
    setInterval: fn => { const id = ++intervalId; intervalCallbacks.set(id, fn); return id; },
    clearInterval: id => intervalCallbacks.delete(id),
    performance: { now: () => fakeNow }, Date, Math, Promise, Map, Set, Error,
    say: message => messages.push(message)
  };
  const makePeerRooms = vm.runInNewContext(source + '\nmakePeerRooms;', context);
  const roomPromise = makePeerRooms().join('arena-abcde', 'client');
  const first = FakeWebSocket.instances[0];
  first.open();
  assert.equal(first.sent[0].type, 'join');
  first.emit('message', { data: JSON.stringify({ type: 'welcome', id: 'fighter-1', authoritative: true,
    resumeToken: 'a'.repeat(64), peers: [], lastInputSeq: 4, inputCounters: { q: 2, e: 1, jump: 3 } }) });
  const room = await roomPromise;
  const firstPing = first.sent.find(message => message.type === 'latency_ping');
  assert.ok(firstPing, 'client starts an application RTT probe after welcome');
  fakeNow = 1035;
  first.emit('message', { data: JSON.stringify({ type: 'latency_pong', id: firstPing.id }) });
  assert.equal(room.networkStats().rttMs, 35, 'client records the RTT sample for its matching probe');
  first.emit('message', { data: JSON.stringify({ type: 'latency_pong', id: firstPing.id + 999 }) });
  assert.equal(room.networkStats().rttMs, 35, 'unmatched pong cannot corrupt RTT');
  fakeNow = 1100;
  [...intervalCallbacks.values()][0]();
  const secondPing = first.sent.filter(message => message.type === 'latency_ping')[1];
  assert.ok(secondPing, 'client periodically sends another RTT probe');
  fakeNow = 1150;
  first.emit('message', { data: JSON.stringify({ type: 'latency_pong', id: secondPing.id }) });
  assert.equal(room.networkStats().rttMs, 39, 'RTT uses a smoothed moving average');
  assert.equal(room.networkStats().jitterMs, 4, 'RTT jitter tracks variation between samples');
  first.emit('message', { data: JSON.stringify({ type: 'server_state', snapshot: { tick: 10, state: { matchId: 'match-1' } } }) });
  assert.equal(room.latestState().tick, 10, 'latest server snapshot is exposed to the game loop');
  first.bufferedAmount = 3000;
  assert.equal(await room.sendInput({ seq: 5 }), false, 'input is skipped when the WebSocket queue is congested');
  assert.equal(room.networkStats().inputBackpressureDrops, 1, 'skipped input is counted for diagnostics');
  assert.equal(room.networkStats().bufferedBytes, 3000, 'WebSocket queue size is exposed');
  first.bufferedAmount = 0;
  let status = [];
  let recovered = null;
  room.onStatus(value => status.push(value));
  room.onReconnect(value => { recovered = value; });
  first.close();
  assert.equal(room.isConnected, false, 'closed transport is not reported as connected');
  assert.equal(room.latestState(), null, 'stale pre-disconnect snapshots are discarded');
  assert.deepEqual(status, ['reconnecting']);
  assert.equal(await room.sendInput({ seq: 5 }), false, 'inputs are not queued while disconnected');
  await wait(450);
  assert.equal(FakeWebSocket.instances.length, 2, 'client opens a replacement socket automatically');
  const second = FakeWebSocket.instances[1];
  second.open();
  assert.equal(second.sent[0].resumeToken, 'a'.repeat(64), 'reconnect presents the stored resume token');
  await wait(4900);
  assert.equal(second.readyState, FakeWebSocket.CLOSED, 'a socket that opens but never receives welcome is closed after timeout');
  assert.equal(FakeWebSocket.instances.length, 3, 'a silent server response triggers another recovery attempt');
  const third = FakeWebSocket.instances[2];
  third.open();
  assert.equal(third.sent[0].resumeToken, 'a'.repeat(64), 'retry keeps using the unconsumed resume token');
  third.emit('message', { data: JSON.stringify({ type: 'welcome', id: 'fighter-1', authoritative: true,
    resumed: true, resumeToken: 'b'.repeat(64), peers: [], lastInputSeq: 12, inputCounters: { q: 5, e: 2, jump: 8 } }) });
  assert.equal(room.isConnected, true);
  assert.equal(room.networkStats().rttMs, null, 'reconnect does not present the previous socket RTT as a fresh sample');
  assert.equal(recovered.lastInputSeq, 12, 'server acknowledgement is passed back to game loop');
  assert.equal(recovered.inputCounters.jump, 8, 'ability counters are restored');
  assert.equal(storage.get('arena.resume.arena-abcde'), 'b'.repeat(64), 'rotated token replaces the consumed token');
  assert.deepEqual(status, ['reconnecting', 'connected']);
  room.leave();
  assert.equal(room.isConnected, false);
  await wait(850);
  assert.equal(FakeWebSocket.instances.length, 3, 'explicit leave cancels further automatic reconnect attempts');

  const closedPromise = makePeerRooms().join('arena-closed', 'client');
  const closedSocket = FakeWebSocket.instances[3];
  closedSocket.open();
  closedSocket.emit('message', { data: JSON.stringify({ type: 'welcome', id: 'fighter-2',
    authoritative: true, resumeToken: 'c'.repeat(64), peers: [], lastInputSeq: -1,
    inputCounters: { q: 0, e: 0, jump: 0 } }) });
  const closedRoom = await closedPromise;
  closedSocket.emit('message', { data: JSON.stringify({ type: 'room_closed' }) });
  assert.equal(closedRoom.isConnected, false, 'server room closure marks the client disconnected');
  assert.equal(storage.has('arena.resume.arena-closed'), false, 'closed rooms discard their obsolete resume token');
  assert.equal(closedSocket.readyState, FakeWebSocket.CLOSED, 'server room closure releases the WebSocket');
  await wait(500);
  assert.equal(FakeWebSocket.instances.length, 4, 'closed rooms are never automatically rejoined');

  let initialRejected = false;
  const silentJoin = makePeerRooms().join('arena-silent', 'client').then(
    () => false, () => { initialRejected = true; return true; });
  const silentSocket = FakeWebSocket.instances[4];
  silentSocket.open();
  await wait(4300);
  assert.equal(await silentJoin, true, 'initial join rejects instead of hanging when server never sends welcome');
  assert.equal(initialRejected, true);
  assert.equal(silentSocket.readyState, FakeWebSocket.CLOSED, 'silent initial socket is released after welcome timeout');

  console.log('PASS: browser adapter reconnects automatically, restores token/sequence/counters, clears stale state, times out silent joins, and stops on explicit or server room closure');
})().catch(error => { console.error(error); process.exitCode = 1; });
