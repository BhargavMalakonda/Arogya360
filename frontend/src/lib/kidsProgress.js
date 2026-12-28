/**
 * kidsProgress.js
 *
 * Uid-scoped progress store for Arogya Play.
 *
 * localStorage key: "kidsProgress_<uid>"
 * All public functions accept a uid string as their first argument.
 * If uid is falsy the key falls back to "kidsProgress_guest" so the
 * page still works before the auth context resolves.
 *
 * ── XP (games, quizzes, stories) ───────────────────────────────────────────
 * Earned once per item id per local calendar day.
 * "Item id" means: game id, quiz id, or story id.
 * addXp(uid, itemId, category, points) is idempotent — a second call with
 * the same uid+itemId on the same local date returns the current state
 * unchanged.
 *
 * ── Coins (daily activities only) ──────────────────────────────────────────
 * 5 coins per activity id per local calendar day.
 * Stored as "pending" until a parent approves them (future feature).
 * addCoin(uid, activityId) awards 5 pending coins, once per day per id.
 * getPendingCoins(uid) returns the current pending total.
 * getTotalCoins(uid) returns pending + approved combined.
 *
 * ── Badge levels ────────────────────────────────────────────────────────────
 * Derived from totalXp. No emoji — level name only.
 *   0   – 49   → Health Rookie
 *   50  – 149  → Health Explorer
 *   150 – 299  → Health Champion
 *   300 – 499  → Healthy Hero
 *   500+       → Super Hero
 *
 * ── Storage schema ──────────────────────────────────────────────────────────
 * {
 *   "totalXp": number,
 *   "categoryXp": { "game": n, "quiz": n, "story": n },
 *   "xpAwardedToday": {           // reset each new local day
 *     "<YYYY-MM-DD>": { "<itemId>": true }
 *   },
 *   "coins": {
 *     "pending":  number,
 *     "approved": number,
 *     "awardedToday": {           // reset each new local day
 *       "<YYYY-MM-DD>": { "<activityId>": true }
 *     }
 *   },
 *   "lastUpdated": "<ISO timestamp>"
 * }
 *
 * No Firestore, no Firebase, no backend, no Gemini.
 */

// ── Date helper — always local calendar date ──────────────────────────────────
export function todayLocalISO() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// ── Storage key ───────────────────────────────────────────────────────────────
function storageKey(uid) {
  return `kidsProgress_${uid || 'guest'}`;
}

// ── Badge definitions — no emoji ──────────────────────────────────────────────
export const BADGE_LEVELS = [
  { minXp: 0,   label: 'Health Rookie',   nextAt: 50   },
  { minXp: 50,  label: 'Health Explorer', nextAt: 150  },
  { minXp: 150, label: 'Health Champion', nextAt: 300  },
  { minXp: 300, label: 'Healthy Hero',    nextAt: 500  },
  { minXp: 500, label: 'Super Hero',      nextAt: null },
];

export function getBadgeForXp(totalXp) {
  for (let i = BADGE_LEVELS.length - 1; i >= 0; i--) {
    if (totalXp >= BADGE_LEVELS[i].minXp) return BADGE_LEVELS[i];
  }
  return BADGE_LEVELS[0];
}

/** Returns 0–1 fraction of progress toward the next badge. 1 at max rank. */
export function getXpFraction(totalXp) {
  const badge = getBadgeForXp(totalXp);
  if (badge.nextAt === null) return 1;
  const span   = badge.nextAt - badge.minXp;
  const earned = totalXp - badge.minXp;
  return Math.min(1, Math.max(0, earned / span));
}

// ── Default state ─────────────────────────────────────────────────────────────
function defaultState() {
  return {
    totalXp:        0,
    categoryXp:     { game: 0, quiz: 0, story: 0 },
    xpAwardedToday: {},
    coins: {
      pending:      0,
      approved:     0,
      awardedToday: {},
    },
    lastUpdated: new Date().toISOString(),
  };
}

// ── Normalise raw parsed object ───────────────────────────────────────────────
function normalise(raw) {
  if (!raw || typeof raw !== 'object') return defaultState();

  const totalXp = typeof raw.totalXp === 'number' && raw.totalXp >= 0
    ? Math.round(raw.totalXp) : 0;

  const catRaw = raw.categoryXp && typeof raw.categoryXp === 'object' ? raw.categoryXp : {};
  const categoryXp = {
    game:  typeof catRaw.game  === 'number' ? Math.round(catRaw.game)  : 0,
    quiz:  typeof catRaw.quiz  === 'number' ? Math.round(catRaw.quiz)  : 0,
    story: typeof catRaw.story === 'number' ? Math.round(catRaw.story) : 0,
  };

  const xpAwardedToday = raw.xpAwardedToday && typeof raw.xpAwardedToday === 'object'
    ? raw.xpAwardedToday : {};

  const rawCoins = raw.coins && typeof raw.coins === 'object' ? raw.coins : {};
  const coins = {
    pending:  typeof rawCoins.pending  === 'number' ? Math.round(rawCoins.pending)  : 0,
    approved: typeof rawCoins.approved === 'number' ? Math.round(rawCoins.approved) : 0,
    awardedToday: rawCoins.awardedToday && typeof rawCoins.awardedToday === 'object'
      ? rawCoins.awardedToday : {},
  };

  return {
    totalXp,
    categoryXp,
    xpAwardedToday,
    coins,
    lastUpdated: typeof raw.lastUpdated === 'string' ? raw.lastUpdated : new Date().toISOString(),
  };
}

// ── Read / write ──────────────────────────────────────────────────────────────
function read(uid) {
  try {
    const raw = localStorage.getItem(storageKey(uid));
    if (!raw) return defaultState();
    return normalise(JSON.parse(raw));
  } catch {
    return defaultState();
  }
}

function write(uid, state) {
  try {
    localStorage.setItem(storageKey(uid), JSON.stringify({
      ...state,
      lastUpdated: new Date().toISOString(),
    }));
  } catch {
    // localStorage write failure (private mode quota) is non-fatal
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Returns the current progress object for the given uid.
 * Always returns a fully-normalised object — never throws.
 */
export function getProgress(uid) {
  return read(uid);
}

/**
 * Returns the total pending coins for the given uid.
 */
export function getPendingCoins(uid) {
  return read(uid).coins.pending;
}

/**
 * Returns the combined total (pending + approved) coins.
 */
export function getTotalCoins(uid) {
  const { coins } = read(uid);
  return coins.pending + coins.approved;
}

/**
 * Awards XP for completing an item (game, quiz, or story).
 * Idempotent: calling again with the same uid+itemId on the same local date
 * returns the unchanged state without adding XP again.
 *
 * @param {string} uid        Firebase uid (or 'guest')
 * @param {string} itemId     Stable id for the game/quiz/story item
 * @param {string} category   'game' | 'quiz' | 'story'
 * @param {number} points     XP to award (clamped 1–500)
 * @returns {{ awarded: boolean, state: object }}
 *   awarded — true if XP was actually added this call, false if already given today
 */
export function addXp(uid, itemId, category, points) {
  const today = todayLocalISO();
  const state = read(uid);

  // Check if already awarded for this item today
  const todayMap = state.xpAwardedToday[today] || {};
  if (todayMap[itemId]) {
    return { awarded: false, state };
  }

  const safePoints   = Math.max(1, Math.min(500, Math.round(Number(points) || 1)));
  const safeCategory = ['game', 'quiz', 'story'].includes(category) ? category : 'game';

  const updated = {
    ...state,
    totalXp: state.totalXp + safePoints,
    categoryXp: {
      ...state.categoryXp,
      [safeCategory]: (state.categoryXp[safeCategory] || 0) + safePoints,
    },
    xpAwardedToday: {
      ...state.xpAwardedToday,
      [today]: { ...todayMap, [itemId]: true },
    },
  };

  write(uid, updated);
  return { awarded: true, state: updated };
}

/**
 * Awards 5 pending coins for completing a daily activity.
 * Idempotent: calling again with the same uid+activityId on the same local date
 * returns the unchanged state without adding coins again.
 *
 * Coins are stored as "pending" — they remain pending until a parent approves
 * them (parent approval feature is future work; this lays the data foundation).
 *
 * @param {string} uid         Firebase uid (or 'guest')
 * @param {string} activityId  Stable id from kidsActivities.js
 * @returns {{ awarded: boolean, state: object }}
 */
export function addCoin(uid, activityId) {
  const today = todayLocalISO();
  const state = read(uid);

  const todayMap = state.coins.awardedToday[today] || {};
  if (todayMap[activityId]) {
    return { awarded: false, state };
  }

  const updated = {
    ...state,
    coins: {
      ...state.coins,
      pending: state.coins.pending + 5,
      awardedToday: {
        ...state.coins.awardedToday,
        [today]: { ...todayMap, [activityId]: true },
      },
    },
  };

  write(uid, updated);
  return { awarded: true, state: updated };
}

/**
 * Moves all pending coins into approved.
 * Called by the parent area after the parent approves today's activities.
 * @param {string} uid
 * @returns {{ approved: number, state: object }}
 */
export function approvePendingCoins(uid) {
  const state = read(uid);
  if (state.coins.pending === 0) return { approved: 0, state };

  const approved = state.coins.pending;
  const updated  = {
    ...state,
    coins: {
      ...state.coins,
      pending:  0,
      approved: state.coins.approved + approved,
    },
  };
  write(uid, updated);
  return { approved, state: updated };
}

/**
 * Discards all pending coins (parent rejects them).
 * @param {string} uid
 * @returns {{ rejected: number, state: object }}
 */
export function rejectPendingCoins(uid) {
  const state = read(uid);
  if (state.coins.pending === 0) return { rejected: 0, state };

  const rejected = state.coins.pending;
  const updated  = {
    ...state,
    coins: { ...state.coins, pending: 0 },
  };
  write(uid, updated);
  return { rejected, state: updated };
}

/**
 * Marks an interactive story as permanently completed for this uid.
 * This is LIFETIME (not daily) — once marked, isStoryComplete() returns
 * true forever, even on replay. Used to gate the "You earned 20 XP!" banner.
 *
 * Stored as an array of story ids in the progress object under `storiesCompleted`.
 *
 * @param {string} uid
 * @param {string} storyId
 * @returns {{ alreadyDone: boolean }}
 */
export function markStoryComplete(uid, storyId) {
  const state = read(uid);
  const done  = Array.isArray(state.storiesCompleted) ? state.storiesCompleted : [];
  if (done.includes(storyId)) return { alreadyDone: true };
  const updated = { ...state, storiesCompleted: [...done, storyId] };
  write(uid, updated);
  return { alreadyDone: false };
}

/**
 * Returns true if the given story has ever been completed by this uid.
 * @param {string} uid
 * @param {string} storyId
 * @returns {boolean}
 */
export function isStoryComplete(uid, storyId) {
  const state = read(uid);
  const done  = Array.isArray(state.storiesCompleted) ? state.storiesCompleted : [];
  return done.includes(storyId);
}

/**
 * Resets all progress to zero and removes the localStorage entry.
 * Exported for future "reset" UI.
 */
export function resetProgress(uid) {
  try {
    localStorage.removeItem(storageKey(uid));
  } catch {
    // silent
  }
  return defaultState();
}

// ── Legacy compatibility shims ────────────────────────────────────────────────
// The old API (addProgress, getBadgeForPoints, getProgressFraction, BADGE_LEVELS
// with emoji) is replaced. Components have been updated to use the new API.
// These shims exist only as a safety net during the transition and should be
// removed once all callers are confirmed updated.

/** @deprecated Use addXp(uid, itemId, category, points) */
export function addProgress(points, category) {
  return addXp('guest', `legacy_${category}_${Date.now()}`, category, points);
}

/** @deprecated Use getBadgeForXp(totalXp) */
export function getBadgeForPoints(totalPoints) {
  return getBadgeForXp(totalPoints);
}

/** @deprecated Use getXpFraction(totalXp) */
export function getProgressFraction(totalXp) {
  return getXpFraction(totalXp);
}
