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
