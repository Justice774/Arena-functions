(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaCombat = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // Shared balance constants copied from the original browser KINDS table.
  // Keep formulas in the simulation; this file is the single source of truth for class stats.
  const CLASS_RULES = Object.freeze({
    root2: Object.freeze({ hp: 120, damageMultiplier: 0.65, range: 8, max: 11, attackCooldown: 1.15, hitDelay: 0.35, qCooldown: 10, eCooldown: 9 }),
    sin: Object.freeze({ hp: 100, damageMultiplier: 0.66, range: 7, max: 9, attackCooldown: 0.4, hitDelay: 0, qCooldown: 8, eCooldown: 9 }),
    sq: Object.freeze({ hp: 110, damageMultiplier: 0.88, range: 8, max: 12, attackCooldown: 0.9, hitDelay: 0.55, qCooldown: 7, eCooldown: 11 }),
    inv: Object.freeze({ hp: 100, damageMultiplier: 1.74, range: 5, max: 11, attackCooldown: 0.7, hitDelay: 0, qCooldown: 6, eCooldown: 10 }),
    exp: Object.freeze({ hp: 100, damageMultiplier: 0.93, range: 7, max: 9, attackCooldown: 0.2, hitDelay: 0, qCooldown: 9, eCooldown: 11, projectileSpeed: 28 }),
    abs: Object.freeze({ hp: 115, damageMultiplier: 0.61, range: 8, max: 12, attackCooldown: 0.75, hitDelay: 0, qCooldown: 10, eCooldown: 6, projectileSpeed: 24 }),
    tan: Object.freeze({ hp: 100, damageMultiplier: 1.31, range: 7, max: 11, attackCooldown: 1.1, hitDelay: 0.38, qCooldown: 12, eCooldown: 10 })
  });

  function classRules(kind) { return CLASS_RULES[kind] || CLASS_RULES.root2; }
  function damageFor(kind, baseDamage, options = {}) {
    if (typeof baseDamage !== 'number' || !Number.isFinite(baseDamage) || baseDamage < 0) throw new RangeError('Invalid base damage');
    const rule = classRules(kind);
    let damage = baseDamage * rule.damageMultiplier;
    if (options.guard) damage *= 0.35;
    if (options.bot) {
      const difficulty = Number.isInteger(options.difficulty) ? Math.max(0, Math.min(2, options.difficulty)) : 1;
      damage *= [0.55, 0.75, 1][difficulty];
    }
    return damage;
  }

  return { CLASS_RULES, classRules, damageFor };
});
