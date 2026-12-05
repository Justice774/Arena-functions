'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../public/index.html'), 'utf8');

test('browser loads shared class rules before declaring KINDS', () => {
  const script = html.indexOf('<script src="/arena-combat.js"></script>');
  const kinds = html.indexOf('const CR=ARENA_COMBAT.CLASS_RULES;');
  assert.notEqual(script, -1);
  assert.notEqual(kinds, -1);
  assert.ok(script < kinds);
});

test('all seven browser classes read HP, damage and cooldown balance from shared rules', () => {
  for (const kind of ['root2', 'sin', 'sq', 'inv', 'exp', 'abs', 'tan']) {
    assert.match(html, new RegExp('hp:CR\\.' + kind + '\\.hp,m:CR\\.' + kind + '\\.damageMultiplier')));
    assert.match(html, new RegExp('q:\\[[^\\]]*,CR\\.' + kind + '\\.qCooldown\\],e:\\[[^\\]]*,CR\\.' + kind + '\\.eCooldown\\]'));
  }
});
