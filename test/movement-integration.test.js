'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

test('browser loads the shared movement kernel before the game simulation', () => {
  const kernel = html.indexOf('<script src="/arena-movement.js"></script>');
  const game = html.indexOf('<script>\n"use strict";');
  assert.notEqual(kernel, -1);
  assert.notEqual(game, -1);
  assert.ok(kernel < game);
});

test('normal movement and the leap use the shared pure kernel', () => {
  assert.match(html, /ArenaMovement\.stepGroundMovement\(f,/);
  assert.match(html, /ArenaMovement\.stepLeap\(L,dt\)/);
  assert.doesNotMatch(html, /const g=groundAt\(f\.x,f\.z,\.55,f\.y\);\s*if\(f\.jumpWish&&f\.y<=g\+\.05\) f\.vy=9\.5;/);
});

test('dash remains an input override and keeps its original class-specific speed', () => {
  assert.match(html, /sp=D\.speed;/);
  assert.match(html, /stepGroundMovement\(f,\{mx,mz,speed:sp,jumpWish:f\.jumpWish\}/);
});
