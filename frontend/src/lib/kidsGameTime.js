/**
 * kidsGameTime.js
 *
 * Uid-scoped daily game-time tracker for Arogya Play.
 *
 * localStorage key: "kidsGameTime_<uid>"
 *
 * Schema:
 * {
 *   "limitMinutes": number,     // parent-set limit, 5–30, default 15
 *   "usedSeconds":  number,     // seconds played today (games only)
 *   "lastResetDate": "YYYY-MM-DD"  // local calendar date of last reset
 * }
 *
 * Day-boundary: any read that finds lastResetDate !== todayLocalISO() resets
 * usedSeconds to 0 and writes the new date before returning.
 * limitMinutes is NEVER reset on a day boundary — it is a persistent setting.
 *
 * Rules:
 *   - Only games count. Activities, quizzes, stories are never charged.
 *   - Only counts while the browser tab is visible (Page Visibility API).
 *   - The timer increments in the UI hook (useGameTimer); this module only
 *     handles persistence and limit logic.
 *
 * API (all synchronous except nothing — pure localStorage):
 *   getGameTimeState(uid)              → { limitMinutes, usedSeconds, limitSeconds, isLocked, remainingSeconds }
 *   setGameLimit(uid, minutes)         → void  (clamps to [5, 30])
 *   addUsedSeconds(uid, seconds)       → { usedSeconds, isLocked, remainingSeconds }
 *   resetUsedSeconds(uid)             → void  (for testing / parent override)
 */

import { todayLocalISO } from './kidsProgress';

// ── Constants ─────────────────────────────────────────────────────────────────
export const LIMIT_MIN_MINUTES  = 5;
export const LIMIT_MAX_MINUTES  = 30;
export const LIMIT_DEFAULT_MINUTES = 15;

// ── Storage key ───────────────────────────────────────────────────────────────
function storageKey(uid) {
  return `kidsGameTime_${uid || 'guest'}`;
}

// ── Default raw state ─────────────────────────────────────────────────────────
function defaultRaw() {
  return {
    limitMinutes: LIMIT_DEFAULT_MINUTES,
    usedSeconds:  0,
    lastResetDate: todayLocalISO(),
  };
}

// ── Normalise + day-boundary reset ───────────────────────────────────────────
function normalise(raw) {
  if (!raw || typeof raw !== 'object') return defaultRaw();

  const limitMinutes = typeof raw.limitMinutes === 'number'
    ? Math.max(LIMIT_MIN_MINUTES, Math.min(LIMIT_MAX_MINUTES, Math.round(raw.limitMinutes)))
    : LIMIT_DEFAULT_MINUTES;

  const today = todayLocalISO();
  const lastResetDate = raw.lastResetDate === today ? today : today;

  // Reset usedSeconds when the stored date differs from today
  const usedSeconds = raw.lastResetDate === today
    ? (typeof raw.usedSeconds === 'number' ? Math.max(0, Math.round(raw.usedSeconds)) : 0)
    : 0;

  return { limitMinutes, usedSeconds, lastResetDate };
}

// ── Read / write helpers ──────────────────────────────────────────────────────
function readRaw(uid) {
  try {
    const str = localStorage.getItem(storageKey(uid));
    if (!str) return defaultRaw();
    return normalise(JSON.parse(str));
  } catch {
    return defaultRaw();
  }
}

function writeRaw(uid, state) {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify(state));
  } catch {
    // quota / private-mode — non-fatal
  }
}

// ── Derived values ────────────────────────────────────────────────────────────
function derived(raw) {
  const limitSeconds    = raw.limitMinutes * 60;
  const isLocked        = raw.usedSeconds >= limitSeconds;
  const remainingSeconds = Math.max(0, limitSeconds - raw.usedSeconds);
  return { ...raw, limitSeconds, isLocked, remainingSeconds };
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Returns the full game-time state for today.
 * Always performs the day-boundary check; writes if the date changed.
 */
export function getGameTimeState(uid) {
  const raw = readRaw(uid);
  // If day-boundary reset happened, persist the zeroed state
  if (raw.lastResetDate !== todayLocalISO() || raw.usedSeconds === 0) {
    // already normalised to today — make sure it's written
  }
  // Write back if the stored date was stale (normalise already reset usedSeconds)
  const stored = (() => {
    try {
      const str = localStorage.getItem(storageKey(uid));
      if (!str) return null;
      const parsed = JSON.parse(str);
      return parsed;
    } catch { return null; }
  })();
  if (stored && stored.lastResetDate !== todayLocalISO()) {
    writeRaw(uid, raw);
  }
  return derived(raw);
}

/**
 * Sets the daily game-time limit (parent setting).
 * Clamped to [LIMIT_MIN_MINUTES, LIMIT_MAX_MINUTES].
 * Does NOT reset usedSeconds — takes effect immediately for the remaining day.
 */
export function setGameLimit(uid, minutes) {
  const raw = readRaw(uid);
  const clamped = Math.max(LIMIT_MIN_MINUTES, Math.min(LIMIT_MAX_MINUTES, Math.round(Number(minutes) || LIMIT_DEFAULT_MINUTES)));
  writeRaw(uid, { ...raw, limitMinutes: clamped });
}

/**
 * Adds elapsed seconds to today's tally.
 * Idempotent-safe: calling with 0 is a no-op.
 * Returns the updated derived state.
 */
export function addUsedSeconds(uid, seconds) {
  if (!seconds || seconds <= 0) return getGameTimeState(uid);
  const raw = readRaw(uid);
  const updated = { ...raw, usedSeconds: raw.usedSeconds + Math.round(seconds) };
  writeRaw(uid, updated);
  return derived(updated);
}

/**
 * Zeroes today's used seconds (parent override / testing).
 */
export function resetUsedSeconds(uid) {
  const raw = readRaw(uid);
  writeRaw(uid, { ...raw, usedSeconds: 0 });
}
