'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

test('browser loads shared geometry before the combat code', () => {
  const geometry = html.indexOf('<script src="/arena-geometry.js"></script>');
  const combat = html.indexOf('<script>\n"use strict";');
  assert.notEqual(geometry, -1);
  assert.notEqual(combat, -1);
  assert.ok(geometry < combat);
});

test('the central hurt function fails closed and checks every 1/x wall, including the owner's own', () => {
  const start = html.indexOf('function hurt(t,amount,from,note){');
  const end = html.indexOf('\nfunction feed(', start);
  assert.notEqual(start, -1);
  assert.notEqual(end, -1);
  const hurt = html.slice(start, end);
  assert.match(hurt, /walls\.length&&\(!window\.ArenaGeometry\|\|window\.ArenaGeometry\.segmentBlockedByAnyBarrier\(/);
});

test('damage is applied in one central location', () => {
  const damageWrites = html.match(/\.hp\s*-=/g) || [];
  assert.equal(damageWrites.length, 1);
  assert.match(html, /t\.hp-=amount;/);
});
