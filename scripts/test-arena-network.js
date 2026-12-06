'use strict';

const assert = require('node:assert/strict');
const { MAX_SERVER_EVENTS_PER_FRAME, selectPendingEvents } = require('../public/arena-network');

const events = Array.from({ length: 1000 }, (_, i) => ({ seq: i + 1, type: 'a' }));
const first = selectPendingEvents(events, 0);
assert.equal(first.length, MAX_SERVER_EVENTS_PER_FRAME);
assert.equal(first[0].seq, 1);
assert.equal(first.at(-1).seq, MAX_SERVER_EVENTS_PER_FRAME);

const second = selectPendingEvents(events, first.at(-1).seq);
assert.equal(second.length, MAX_SERVER_EVENTS_PER_FRAME);
assert.equal(second[0].seq, MAX_SERVER_EVENTS_PER_FRAME + 1);

const final = selectPendingEvents(events, 984);
assert.equal(final.length, 16);
assert.equal(final[0].seq, 985);
assert.equal(final.at(-1).seq, 1000);

let cursor = 0;
const replayed = [];
while (cursor < events.length) {
  const batch = selectPendingEvents(events, cursor);
  assert.ok(batch.length > 0, 'a non-empty backlog must always make forward progress');
  replayed.push(...batch.map(event => event.seq));
  cursor = batch.at(-1).seq;
}
assert.deepEqual(replayed, events.map(event => event.seq),
  'repeated bounded batches eventually replay every pending event exactly once');

assert.deepEqual(selectPendingEvents(events, 1000), []);
assert.deepEqual(selectPendingEvents(null, 0), []);
assert.deepEqual(selectPendingEvents(events, 0, 0), []);
assert.deepEqual(selectPendingEvents([
  null, { seq: 1.5 }, { seq: Number.MAX_SAFE_INTEGER + 1 }, { seq: 3 }
], 0).map(event => event.seq), [3]);

console.log('PASS: server combat event replay is bounded per render frame without dropping queued events');
