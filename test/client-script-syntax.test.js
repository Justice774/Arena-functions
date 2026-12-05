'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('all inline browser scripts parse as valid JavaScript', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attrs, body]) => !/\bsrc\s*=/.test(attrs) && body.trim());
  assert.ok(scripts.length >= 2, 'expected the game and multiplayer inline scripts');
  for (let i = 0; i < scripts.length; i++) {
    assert.doesNotThrow(
      () => new vm.Script(scripts[i][2], { filename: `public/index.html:inline-script-${i + 1}` }),
      `inline script ${i + 1} should parse`
    );
  }
});


test('replay cursor recovers after a high outlier followed by normal events', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function replay\(events,snapshotSeq\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'replay function should exist');
  const seenEvents = [];
  const context = {
    net: { seen: 0, lastReplaySnapshotSeq: 0, lastReplayRestartSignature: null },
    fighters: [{}],
    player: null,
    validReplayEvent: ev => Array.isArray(ev) && ev.length === 4 &&
      Number.isSafeInteger(ev[0]) && ev[0] >= 1 && ev[0] <= 1e9 &&
      ev[1] === 'h' && ev[2] === 0 && Number.isFinite(ev[3]),
    floatText: (...args) => seenEvents.push(args),
    num: value => value
  };
  vm.runInNewContext(match[0], context);
  context.replay([[1e9, 'h', 0, 1]], 1);
  assert.equal(context.net.seen, 1e9);
  context.replay([[1e9, 'h', 0, 1], [318, 'h', 0, 2]], 2);
  assert.equal(context.net.seen, 318);
  assert.equal(seenEvents.length, 2, 'the normal event after the outlier should replay');
  context.replay([[1e9, 'h', 0, 1], [318, 'h', 0, 2], [319, 'h', 0, 3]], 3);
  assert.equal(context.net.seen, 319);
  assert.equal(seenEvents.length, 3, 'a persistent outlier must not cause duplicate replay');
});

test('replay cursor recovers after an outlier ages out of the rolling event log', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function replay\(events,snapshotSeq\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'replay function should exist');
  const seenEvents = [];
  const context = {
    net: { seen: 1e9, lastReplaySnapshotSeq: 1, lastReplayRestartSignature: null },
    fighters: [{}],
    player: null,
    validReplayEvent: ev => Array.isArray(ev) && ev.length === 4 &&
      Number.isSafeInteger(ev[0]) && ev[0] >= 1 && ev[0] <= 1e9 &&
      ev[1] === 'h' && ev[2] === 0 && Number.isFinite(ev[3]),
    floatText: (...args) => seenEvents.push(args),
    num: value => value
  };
  vm.runInNewContext(match[0], context);
  context.replay([[319, 'h', 0, 3]], 2);
  assert.equal(context.net.seen, 319);
  assert.equal(seenEvents.length, 1);
});


test('host stall discards queued guest edge inputs instead of firing them late', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function remoteInput\(f\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'remoteInput function should exist');
  let now = 1000;
  const peer = { peer: 'guest-1', inputReceivedAt: 900, presence: {
    inp: { m: 'm1', q: 4, e: 2, j: 7, mx: 0, mz: 0, a: 0, f: 0, x: 0, y: 0, z: 0 }
  }};
  const fighter = { remote: 'guest-1', x: 0, y: 0, z: 0, seen: { q: 0, e: 0, j: 0 } };
  const context = {
    net: { matchId: 'm1', hostStallUntil: 1300, room: { peers: () => [peer] } },
    performance: { now: () => now },
    num: value => Number.isFinite(+value) ? +value : 0
  };
  vm.runInNewContext(match[0], context);
  const duringStall = context.remoteInput(fighter);
  assert.ok(!duringStall.q);
  assert.ok(!duringStall.e);
  assert.equal(duringStall.jump, false);
  assert.deepEqual(fighter.seen, { q: 4, e: 2, j: 7 });

  now = 1400;
  const afterStall = context.remoteInput(fighter);
  assert.ok(!afterStall.q);
  assert.ok(!afterStall.e);
  assert.equal(afterStall.jump, false);
});


test('host frame loop starts an input-discard window after a long stall', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function frame\(now\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'frame function should exist');
  const context = {
    last: 0,
    net: { role: 'host', hostStallUntil: 0 },
    state: 'menu',
    requestAnimationFrame: () => {},
    camera: { position: { set: () => {} }, lookAt: () => {} },
    renderer: { render: () => {} },
    scene: {},
    draw: () => {},
    Math
  };
  vm.runInNewContext(match[0], context);
  context.frame(1000);
  assert.equal(context.net.hostStallUntil, 1350);
});


test('guest detects a stalled host snapshot stream and clears the warning on recovery', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function trackHostSnapshot\(host,now\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'trackHostSnapshot helper should exist');
  const context = { net: {} };
  vm.runInNewContext(match[0], context);
  const host = { presence: { g: { id: 'm1', v: 10, o: 0 } } };
  assert.equal(context.trackHostSnapshot(host, 1000), false);
  assert.equal(context.trackHostSnapshot(host, 2000), false);
  assert.equal(context.trackHostSnapshot(host, 2900), true);
  host.presence.g = { id: 'm1', v: 11, o: 0 };
  assert.equal(context.trackHostSnapshot(host, 3000), false);
  assert.equal(context.net.hostSnapshotV, 11);
});


test('guest reconnects to the room and waits for the next match', async () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function reconnectGuest\(\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'reconnectGuest helper should exist');
  const joined = [];
  const status = { textContent: '', hidden: true };
  const room = {
    presence: patch => { joined.push(patch); return Promise.resolve(); },
    leave: () => Promise.resolve()
  };
  const context = {
    net: { role: 'client', code: 'ABCDE', reconnecting: false, count: { q: 7, e: 4, j: 3 }, game: { id: 'old' }, applied: {} },
    keys: { KeyQ: true, Space: true }, firing: true, jumpPressed: true,
    touch: { x: 1, y: -1 }, aimPad: { active: true },
    rooms: { join: async (...args) => { joined.push(args); return room; } },
    performance: { now: () => 1000 },
    $: () => status,
    say: () => {},
    myNick: () => 'Guest',
    chosen: 'root2',
    setTimeout: () => 0
  };
  vm.runInNewContext(match[0], context);
  context.reconnectGuest();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(context.net.room, room);
  assert.equal(context.net.reconnecting, false);
  assert.equal(context.net.awaitingNextMatch, true);
  assert.equal(context.net.game, null);
  assert.equal(context.net.matchId, null);
  assert.equal(context.net.count.q, 0);
  assert.equal(context.net.count.e, 0);
  assert.equal(context.net.count.j, 0);
  assert.deepEqual(context.keys, { KeyQ: false, Space: false });
  assert.equal(context.firing, false);
  assert.equal(context.jumpPressed, false);
  assert.deepEqual(context.touch, { x: 0, y: 0 });
  assert.equal(context.aimPad.active, false);
  assert.equal(status.hidden, false);
  assert.match(status.textContent, /следующего матча/);
  assert.equal(joined[0][0], 'arena-abcde');
  assert.equal(joined[0][1], 'client');
  assert.equal(joined[1].host, false);
});
