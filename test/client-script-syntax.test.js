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
    net: { seen: 0, lastReplaySnapshotSeq: 0 },
    fighters: [{}],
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
});

test('replay cursor recovers after an outlier ages out of the rolling event log', () => {
  const html = fs.readFileSync(require.resolve('../public/index.html'), 'utf8');
  const match = html.match(/function replay\(events,snapshotSeq\)\{[\s\S]*?\n\}/);
  assert.ok(match, 'replay function should exist');
  const seenEvents = [];
  const context = {
    net: { seen: 1e9, lastReplaySnapshotSeq: 1 },
    fighters: [{}],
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
