'use strict';

const DEFAULT_INPUT_TIMEOUT_MS = 250;
const DEFAULT_MAX_INPUT_AGE_MS = 750;
const DEFAULT_INPUT_FUTURE_SKEW_MS = 50;
const DEFAULT_INPUT_RATE_PER_SECOND = 90;
const DEFAULT_INPUT_BURST = 120;
const DEFAULT_MAX_PLAYERS = 10;
const DEFAULT_MAX_CATCH_UP_TICKS = 5;

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function neutralInput() {
  return {
    mx: 0, mz: 0, aiming: false, fire: false,
    aim: { x: 0, y: 0, z: 0 }, q: false, e: false, jump: false
  };
}

function sanitizeInput(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const aim = raw.aim && typeof raw.aim === 'object' && !Array.isArray(raw.aim)
    ? raw.aim : {};
  const values = [raw.mx, raw.mz, aim.x, aim.y, aim.z];
  if (values.some(value => value !== undefined && !Number.isFinite(value))) return null;

  return {
    mx: clamp(finite(raw.mx), -1, 1),
    mz: clamp(finite(raw.mz), -1, 1),
    aiming: raw.aiming === true,
    fire: raw.fire === true,
    aim: {
      x: clamp(finite(aim.x), -64, 64),
      y: clamp(finite(aim.y), -8, 32),
      z: clamp(finite(aim.z), -64, 64)
    },
    q: Number.isSafeInteger(raw.q) && raw.q >= 0 ? raw.q : 0,
    e: Number.isSafeInteger(raw.e) && raw.e >= 0 ? raw.e : 0,
    jump: Number.isSafeInteger(raw.jump) && raw.jump >= 0 ? raw.jump : 0
  };
}

/**
 * Fixed-step, server-owned room runtime.
 *
 * The runtime deliberately knows nothing about Three.js, DOM nodes, or client
 * state snapshots. Game rules are supplied by the server-only simulateTick
 * callback. A client can submit input, never authoritative positions/health.
 */
class AuthoritativeRoom {
  constructor(options = {}) {
    if (typeof options.simulateTick !== 'function') {
      throw new TypeError('simulateTick callback is required');
    }
    this.roomId = String(options.roomId || '');
    this.tickRate = clamp(Math.floor(finite(options.tickRate, 60)), 10, 120);
    this.tickMs = 1000 / this.tickRate;
    this.snapshotIntervalMs = 1000 / clamp(Math.floor(finite(options.snapshotRate, 20)), 1, 60);
    this.inputTimeoutMs = Math.max(50, finite(options.inputTimeoutMs, DEFAULT_INPUT_TIMEOUT_MS));
    this.inputRatePerSecond = clamp(finite(options.inputRatePerSecond, DEFAULT_INPUT_RATE_PER_SECOND), 10, 240);
    this.inputBurst = clamp(finite(options.inputBurst, DEFAULT_INPUT_BURST), 10, 300);
    this.maxPlayers = clamp(Math.floor(finite(options.maxPlayers, DEFAULT_MAX_PLAYERS)), 1, DEFAULT_MAX_PLAYERS);
    this.maxCatchUpTicks = clamp(Math.floor(finite(options.maxCatchUpTicks, DEFAULT_MAX_CATCH_UP_TICKS)), 1, 12);
    this.simulateTick = options.simulateTick;
    this.serializeState = typeof options.serializeState === 'function'
      ? options.serializeState : state => state;
    this.state = options.initialState === undefined ? {} : options.initialState;
    this.players = new Map();
    this.tick = 0;
    this.accumulatorMs = 0;
    this.snapshotAccumulatorMs = 0;
    this.lastNowMs = null;
    this.stopped = false;
  }

  addPlayer(id, metadata = {}) {
    if (this.stopped || typeof id !== 'string' || !id || this.players.has(id)) return false;
    if (this.players.size >= this.maxPlayers) return false;
    this.players.set(id, {
      id,
      metadata: metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? { ...metadata } : {},
      input: neutralInput(),
      lastInputAt: -Infinity,
      lastSeq: -1,
      inputTokens: this.inputBurst,
      inputTokenAt: null,
      lastQ: 0,
      lastE: 0,
      lastJump: 0
    });
    return true;
  }

  removePlayer(id) {
    return this.players.delete(id);
  }

  submitInput(id, packet, nowMs) {
    if (this.stopped) return false;
    const player = this.players.get(id);
    if (!player || !packet || !Number.isSafeInteger(packet.seq) || packet.seq < 0) return false;
    if (packet.seq <= player.lastSeq) return false;
    const acceptedAt = finite(nowMs, 0);
    // The client echoes the server timestamp from its latest snapshot. This lets
    // us reject queued controls after a long network stall instead of treating
    // an old Q/E/jump press as a fresh action when TCP finally drains.
    if (packet.serverTime !== undefined) {
      if (!Number.isFinite(packet.serverTime) ||
          packet.serverTime > acceptedAt + DEFAULT_INPUT_FUTURE_SKEW_MS) return false;
      if (acceptedAt - packet.serverTime > DEFAULT_MAX_INPUT_AGE_MS) {
        // Drop delayed ability/jump edges as well as stale movement. Otherwise
        // the next fresh packet could replay a Q/E/jump pressed during an outage.
        for (const key of ['q', 'e', 'jump']) {
          if (Number.isSafeInteger(packet[key]) && packet[key] >= 0) {
            const lastKey = key === 'q' ? 'lastQ' : key === 'e' ? 'lastE' : 'lastJump';
            player[lastKey] = Math.max(player[lastKey], packet[key]);
          }
        }
        return false;
      }
    }

    const input = sanitizeInput(packet);
    if (!input) return false;
    if (player.inputTokenAt === null) {
      player.inputTokenAt = acceptedAt;
    } else {
      const elapsedMs = Math.max(0, acceptedAt - player.inputTokenAt);
      player.inputTokens = Math.min(this.inputBurst,
        player.inputTokens + elapsedMs * this.inputRatePerSecond / 1000);
      player.inputTokenAt = Math.max(player.inputTokenAt, acceptedAt);
    }
    if (player.inputTokens < 1) return false;
    player.inputTokens -= 1;

    player.lastSeq = packet.seq;
    player.lastInputAt = acceptedAt;
    player.input = input;
    return true;
  }

  _inputsForTick(nowMs) {
    const inputs = new Map();
    for (const player of this.players.values()) {
      const fresh = nowMs - player.lastInputAt <= this.inputTimeoutMs;
      const source = fresh ? player.input : neutralInput();
      // Consume edge counters even when the packet has gone stale. Otherwise
      // an old Q/E/jump press could fire much later when the player reconnects.
      const q = fresh && source.q > player.lastQ;
      const e = fresh && source.e > player.lastE;
      const jump = fresh && source.jump > player.lastJump;
      player.lastQ = Math.max(player.lastQ, player.input.q);
      player.lastE = Math.max(player.lastE, player.input.e);
      player.lastJump = Math.max(player.lastJump, player.input.jump);
      inputs.set(player.id, {
        mx: source.mx, mz: source.mz, aiming: source.aiming,
        fire: source.fire, aim: { ...source.aim }, q, e, jump
      });
    }
    return inputs;
  }

  snapshot(nowMs) {
    return {
      type: 'server_state',
      roomId: this.roomId,
      tick: this.tick,
      serverTime: finite(nowMs, 0),
      players: [...this.players.values()].map(player => ({
        id: player.id, lastInputSeq: player.lastSeq, metadata: { ...player.metadata }
      })),
      state: this.serializeState(this.state, this.players, this.tick)
    };
  }

  advance(nowMs) {
    if (this.stopped) return { steps: 0, snapshot: null, droppedMs: 0 };
    nowMs = finite(nowMs, 0);
    if (this.lastNowMs === null) {
      this.lastNowMs = nowMs;
      return { steps: 0, snapshot: null, droppedMs: 0 };
    }
    const elapsed = Math.max(0, nowMs - this.lastNowMs);
    this.lastNowMs = Math.max(this.lastNowMs, nowMs);

    this.accumulatorMs += elapsed;
    this.snapshotAccumulatorMs += elapsed;
    const maxBacklog = this.tickMs * this.maxCatchUpTicks;
    let droppedMs = 0;
    if (this.accumulatorMs > maxBacklog) {
      droppedMs = this.accumulatorMs - maxBacklog;
      this.accumulatorMs = maxBacklog;
    }

    let steps = 0;
    while (this.accumulatorMs + 1e-7 >= this.tickMs && steps < this.maxCatchUpTicks) {
      const inputs = this._inputsForTick(nowMs);
      this.simulateTick(this.state, inputs, this.tickMs / 1000, this.tick + 1);
      this.tick++;
      this.accumulatorMs -= this.tickMs;
      steps++;
    }

    let snapshot = null;
    if (this.snapshotAccumulatorMs + 1e-7 >= this.snapshotIntervalMs) {
      this.snapshotAccumulatorMs %= this.snapshotIntervalMs;
      snapshot = this.snapshot(nowMs);
    }
    return { steps, snapshot, droppedMs };
  }

  stop() {
    this.stopped = true;
    this.players.clear();
    this.accumulatorMs = 0;
    this.snapshotAccumulatorMs = 0;
  }
}

module.exports = { AuthoritativeRoom, sanitizeInput, neutralInput };
