'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

test('browser loads shared arena world helpers before game code', () => {
  const world = html.indexOf('<script src="/arena-world.js"></script>');
  const game = html.indexOf('<script>\n"use strict";');
  assert.notEqual(world, -1);
  assert.ok(world < game);
});

test('browser terrain and collision functions delegate to the shared module', () => {
  assert.match(html, /function groundAt\(x,z,r,y\)\{return ArenaWorld\.groundAt\(x,z,r,y,blocks\);\}/);
  assert.match(html, /function blocked\(x,z,y,r=\.55\)\{return ArenaWorld\.blocked\(x,z,y,r,blocks,walls\);\}/);
  assert.match(html, /ArenaWorld\.solidAt\(x,y,z,own,blocks,walls\)/);
});
