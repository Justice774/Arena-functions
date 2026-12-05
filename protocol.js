'use strict';

const ALLOWED_PRESENCE = new Set(['nick', 'kind', 'inp', 'g']);
const INPUT_KEYS = new Set(['m', 'mx', 'mz', 'a', 'f', 'x', 'y', 'z', 'q', 'e', 'j', 'p']);

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// Bound the parsed JSON tree before any stringify or relay operation.
function isBoundedJson(value, maxDepth = 8, maxNodes = 3000) {
  const stack = [{ value, depth: 0 }];
  let nodes = 0;
  while (stack.length) {
    const item = stack.pop();
    if (++nodes > maxNodes || item.depth > maxDepth) return false;
    const v = item.value;
    if (v === null || typeof v === 'boolean') continue;
    if (typeof v === 'string') {
      if (v.length > 4096) return false;
      continue;
    }
    if (typeof v === 'number') {
      if (!Number.isFinite(v)) return false;
      continue;
    }
    if (Array.isArray(v)) {
      if (v.length > 100) return false;
      for (const child of v) stack.push({ value: child, depth: item.depth + 1 });
      continue;
    }
    if (!isPlainObject(v)) return false;
    const keys = Object.keys(v);
    if (keys.length > 40) return false;
    for (const key of keys) {
      if (key.length > 64) return false;
      stack.push({ value: v[key], depth: item.depth + 1 });
    }
  }
  return true;
}

function validInput(input) {
  if (!isPlainObject(input) || !isBoundedJson(input, 2, 32)) return false;
  for (const key of Object.keys(input)) if (!INPUT_KEYS.has(key)) return false;
  if (typeof input.m !== 'string' || input.m.length > 64) return false;
  for (const key of ['mx', 'mz']) if (typeof input[key] !== 'number' || !Number.isFinite(input[key]) || Math.abs(input[key]) > 2) return false;
  for (const key of ['x', 'y', 'z']) if (typeof input[key] !== 'number' || !Number.isFinite(input[key]) || Math.abs(input[key]) > 10000) return false;
  for (const key of ['a', 'f']) if (![0, 1, false, true].includes(input[key])) return false;
  for (const key of ['q', 'e', 'j']) if (!Number.isSafeInteger(input[key]) || input[key] < 0 || input[key] > 1e9) return false;
  if (input.p !== undefined && (!Number.isSafeInteger(input.p) || input.p < 1 || input.p > 1e9)) return false;
  return true;
}

// Host event tuples are consumed by the guest's replay() renderer. Validate
// their exact layouts here so malformed events never reach that code.
function validGameEvent(event, fighterCount) {
  if (!Array.isArray(event) || !Number.isSafeInteger(event[0]) || event[0] < 1 || event[0] > 1e9 ||
      typeof event[1] !== 'string') return false;
  const [seq, type, actor, ...args] = event;
  if (type === 'h') {
    return event.length === 4 && Number.isInteger(actor) && actor >= 0 && actor < fighterCount &&
      typeof args[0] === 'number' && Number.isFinite(args[0]) && args[0] >= 0 && args[0] <= 10000;
  }
  if (type === 'k') {
    return event.length === 4 && Number.isInteger(actor) && actor >= -1 && actor < fighterCount &&
      Number.isInteger(args[0]) && args[0] >= 0 && args[0] < fighterCount;
  }
  if (!['a', 'q', 'e'].includes(type) || event.length !== 11 ||
      !Number.isInteger(actor) || actor < 0 || actor >= fighterCount) return false;
  const [face, x, y, z, squared, series, xValue, seriesT] = args;
  return [face, x, y, z, squared, series, xValue, seriesT].every(Number.isFinite) &&
    Math.abs(face) <= 1000 && Math.abs(x) <= 10000 && Math.abs(y) <= 10000 &&
    Math.abs(z) <= 10000 && Math.abs(squared) <= 10000 && Math.abs(series) <= 10000 &&
    Math.abs(xValue) <= 10000 && Math.abs(seriesT) <= 10000;
}

function validGame(game) {
  if (!isPlainObject(game) || !isBoundedJson(game, 8, 2500)) return false;
  if (typeof game.id !== 'string' || game.id.length > 64) return false;
  if (game.v !== undefined && (!Number.isSafeInteger(game.v) || game.v < 1 || game.v > 1e9)) return false;
  if (!['frags', 'time'].includes(game.m) || ![0, 1].includes(game.c) ||
      typeof game.l !== 'number' || !Number.isFinite(game.l) ||
      typeof game.t !== 'number' || !Number.isFinite(game.t) ||
      ![0, 1].includes(game.o) || !Number.isInteger(game.w) || game.w < -1 || game.w > 7) return false;
  if (!Array.isArray(game.r) || !Array.isArray(game.f) || game.r.length > 8 || game.f.length > 8 || game.r.length !== game.f.length) return false;
  if (!Array.isArray(game.e) || game.e.length > 40) return false;
  if (game.a !== undefined && (!Array.isArray(game.a) || game.a.length > 8 ||
      !game.a.every(row => Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' &&
        row[0].length <= 64 && Number.isSafeInteger(row[1]) && row[1] >= 1 && row[1] <= 1e9))) return false;
  for (const row of game.r) {
    if (!Array.isArray(row) || row.length !== 4 ||
        !(typeof row[0] === 'string' && row[0].length <= 64) ||
        typeof row[1] !== 'string' || row[1].length > 16 ||
        typeof row[2] !== 'string' || row[2].length > 14 ||
        !(row[3] === null || Number.isFinite(row[3]))) return false;
  }
  for (const row of game.f) {
    if (!Array.isArray(row) || row.length !== 17 ||
        row.some(v => typeof v !== 'number' || !Number.isFinite(v))) return false;
  }
  if (!game.e.every(event => validGameEvent(event, game.r.length))) return false;
  return true;
}

function validatePresence(incoming, role) {
  if (!isPlainObject(incoming) || !isBoundedJson(incoming, 8, 3000)) return null;
  const patch = {};
  for (const key of Object.keys(incoming)) {
    if (!ALLOWED_PRESENCE.has(key)) continue;
    const value = incoming[key];
    if (key === 'nick') {
      if (typeof value !== 'string' || value.length > 14) return null;
      patch.nick = value;
    } else if (key === 'kind') {
      if (typeof value !== 'string' || value.length > 16) return null;
      patch.kind = value;
    } else if (key === 'inp') {
      if (value === null) continue;
      if (role !== 'client' || !validInput(value)) return null;
      // Clamp aim coordinates rather than rejecting the entire control packet.
      patch.inp = { ...value, x: Math.max(-100, Math.min(100, value.x)), y: Math.max(-20, Math.min(20, value.y)), z: Math.max(-100, Math.min(100, value.z)) };
    } else if (key === 'g') {
      if (value === null) continue;
      if (role !== 'host' || !validGame(value)) return null;
      patch.g = value;
    }
  }
  if (role === 'host') patch.host = true;
  else patch.host = false;
  return patch;
}

function safePathname(rawUrl) {
  try {
    if (typeof rawUrl !== 'string' || rawUrl.startsWith('//')) return null;
    return new URL(rawUrl, 'http://localhost').pathname;
  } catch {
    return null;
  }
}

module.exports = { isBoundedJson, validatePresence, safePathname, validGameEvent };
