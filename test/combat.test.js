'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { CLASS_RULES, classRules, damageFor } = require('../src/combat');

test('contains the seven original class balance profiles', () => {
  assert.deepEqual(Object.keys(CLASS_RULES), ['root2', 'sin', 'sq', 'inv', 'exp', 'abs', 'tan']);
  assert.equal(CLASS_RULES.root2.hp, 120);
  assert.equal(CLASS_RULES.inv.damageMultiplier, 1.74);
  assert.equal(CLASS_RULES.exp.projectileSpeed, 28);
  assert.equal(CLASS_RULES.abs.projectileSpeed, 24);
});

test('unknown class safely falls back to root2 rules', () => {
  assert.equal(classRules('unknown'), CLASS_RULES.root2);
});

test('applies class damage multiplier before guard and bot difficulty modifiers', () => {
  assert.equal(damageFor('root2', 20), 13);
  assert.equal(damageFor('root2', 20, { guard: true }), 4.55);
  assert.equal(damageFor('root2', 20, { bot: true, difficulty: 0 }), 7.15);
  assert.equal(damageFor('root2', 20, { bot: true, difficulty: 2 }), 13);
});

test('rejects invalid raw damage values', () => {
  assert.throws(() => damageFor('sin', -1), /damage/i);
  assert.throws(() => damageFor('sin', Infinity), /damage/i);
});
