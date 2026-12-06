(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ArenaGameplay = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const RED_SURGE_DURATION = 1.6;
  const RED_OVERHEAT_DURATION = 3.0;
  const FIELD_DURATION = 3.0;
  const FIELD_FIRST_TICK = 0.8;
  const FIELD_TICK_INTERVAL = 0.5;
  const FIELD_START_RADIUS = 0.9;
  const FIELD_MAX_RADIUS = 3.0;
  const SIN_ARC = 0.38;
  const SIN_WHIP_WINDUP = 0.3;
  // Slightly forgiving contact radii compensate for fast targets and 60 Hz sampling.
  const SIN_WHIP_HIT_RADIUS = 0.8;
  const RED_SPROUT_HIT_RADIUS = 0.9;
  const SIN_WHIP_LENGTH = 8;

  function sproutSpeed(elapsed) {
    return Math.min(14, 5 + 18 * Math.max(0, elapsed));
  }
  function sproutDamage(travelDistance) {
    return Math.min(26, 5 + Math.max(0, travelDistance) * 2.15);
  }
  function fieldRadius(elapsed) {
    return Math.min(FIELD_MAX_RADIUS, FIELD_START_RADIUS + Math.max(0, elapsed - FIELD_FIRST_TICK));
  }
  function fieldTickTimes() {
    const ticks = [];
    for (let t = FIELD_FIRST_TICK; t <= FIELD_DURATION + 1e-9; t += FIELD_TICK_INTERVAL) ticks.push(Number(t.toFixed(3)));
    return ticks;
  }
  function isSinCrest(elapsed) {
    return Math.abs(Math.sin(2 * elapsed)) > 0.9;
  }
  function redMoveMultiplier(surge, overheat) {
    if (surge > 0) return 1.5;
    if (overheat > 1.4) return 1;
    if (overheat > 0) return 0.6;
    return 1;
  }
  function sinWhipDamage(crest) {
    return crest ? 25 : 13;
  }
  function angleWithinArc(angle, facing, halfArc = SIN_ARC) {
    const delta = Math.atan2(Math.sin(angle - facing), Math.cos(angle - facing));
    return Math.abs(delta) <= halfArc;
  }

  return Object.freeze({
    RED_SURGE_DURATION, RED_OVERHEAT_DURATION, FIELD_DURATION, FIELD_FIRST_TICK,
    FIELD_TICK_INTERVAL, FIELD_START_RADIUS, FIELD_MAX_RADIUS, SIN_ARC,
    SIN_WHIP_WINDUP, SIN_WHIP_LENGTH, SIN_WHIP_HIT_RADIUS, RED_SPROUT_HIT_RADIUS,
    sproutSpeed, sproutDamage, fieldRadius, fieldTickTimes,
    isSinCrest, redMoveMultiplier, sinWhipDamage, angleWithinArc
  });
});
