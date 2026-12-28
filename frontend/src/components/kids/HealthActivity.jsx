/**
 * HealthActivity.jsx
 *
 * Daily Activities checklist + Movement Challenges for Arogya Play.
 *
 * ── Sections ───────────────────────────────────────────────────────────────
 *   1. Checklist   — 4 habit items (drink water, brush ×2, eat fruit)
 *   2. Challenges  — 3 movement challenges (dance, stretch, march)
 *
 * ── Reward model ───────────────────────────────────────────────────────────
 *   Both sections award 5 pending coins per item per local calendar day.
 *   No XP is awarded from either section.
 *   addCoin is idempotent (once per id per day).
 *
 * ── Storage ────────────────────────────────────────────────────────────────
 *   localStorage key: "kidsActivities_<uid>"
 *   Schema:
 *   {
 *     "lastResetDate":     "YYYY-MM-DD",
 *     "checked":           { "<activityId>": boolean },
 *     "coinAwarded":       { "<activityId>": boolean },
 *     "challengesAwarded": { "<challengeId>": boolean }
 *   }
 *
 *   Day-boundary (local date) resets checked, coinAwarded, challengesAwarded.
 *
 * ── Privacy ────────────────────────────────────────────────────────────────
 *   No camera, microphone, or geolocation is used anywhere.
 *
 * Props:
 *   uid           {string}   — Firebase uid; falsy → 'guest'
 *   onBack        {function} — return to Arogya Play hub
 *   onCoinEarned  {function} — called with no args after any coin is awarded
 */

import React, { useCallback, useState } from 'react';
import kidsActivities from '../../data/kidsActivities';
import kidsChallenges from '../../data/kidsChallenges';
import MovementChallenge from './MovementChallenge';
import { addCoin, todayLocalISO } from '../../lib/kidsProgress';

// ── Storage key ───────────────────────────────────────────────────────────────
function activityKey(uid) {
  return `kidsActivities_${uid || 'guest'}`;
}

// ── Build fresh daily state ───────────────────────────────────────────────────
function buildFreshState(dateStr) {
  const checked          = {};
  const coinAwarded      = {};
  const challengesAwarded = {};
  kidsActivities.forEach((a) => { checked[a.id] = false; coinAwarded[a.id] = false; });
  kidsChallenges.forEach((c) => { challengesAwarded[c.id] = false; });
  return { lastResetDate: dateStr, checked, coinAwarded, challengesAwarded };
}

// ── Load & day-boundary check ─────────────────────────────────────────────────
function loadState(uid) {
  try {
    const raw = localStorage.getItem(activityKey(uid));
    if (!raw) return buildFreshState(todayLocalISO());

    const parsed = JSON.parse(raw);
    const today  = todayLocalISO();

    if (!parsed.lastResetDate || parsed.lastResetDate !== today) {
      const fresh = buildFreshState(today);
      localStorage.setItem(activityKey(uid), JSON.stringify(fresh));
      return fresh;
    }

    // Same day — ensure all ids present (handles new activities/challenges added in updates)
    const checked          = parsed.checked          ?? {};
    const coinAwarded      = parsed.coinAwarded      ?? {};
    const challengesAwarded = parsed.challengesAwarded ?? {};

    kidsActivities.forEach((a) => {
      if (!(a.id in checked))     checked[a.id]     = false;
      if (!(a.id in coinAwarded)) coinAwarded[a.id] = false;
    });
    kidsChallenges.forEach((c) => {
      if (!(c.id in challengesAwarded)) challengesAwarded[c.id] = false;
    });

    return { lastResetDate: today, checked, coinAwarded, challengesAwarded };
  } catch {
    return buildFreshState(todayLocalISO());
  }
}

function persistState(uid, state) {
  try {
    localStorage.setItem(activityKey(uid), JSON.stringify(state));
  } catch { /* non-fatal */ }
}

// ── Component ─────────────────────────────────────────────────────────────────
const HealthActivity = ({ uid, onBack, onCoinEarned }) => {
  const [state, setState]               = useState(() => loadState(uid));
  const [activeChallenge, setActiveChallenge] = useState(null); // challenge id | null

  const { checked, coinAwarded, challengesAwarded } = state;

  // ── Counts ────────────────────────────────────────────────────────────────
  const checklistDone   = kidsActivities.filter((a) => checked[a.id]).length;
  const challengesDone  = kidsChallenges.filter((c) => challengesAwarded[c.id]).length;
  const totalItems      = kidsActivities.length + kidsChallenges.length;
  const doneItems       = checklistDone + challengesDone;
  const allDone         = doneItems === totalItems;
  const progressPct     = totalItems > 0 ? Math.round((doneItems / totalItems) * 100) : 0;

  // ── Checklist toggle ──────────────────────────────────────────────────────
  const handleToggle = useCallback((activity) => {
    setState((prev) => {
      const wasChecked      = prev.checked[activity.id];
      const alreadyRewarded = prev.coinAwarded[activity.id];
      const nowChecked      = !wasChecked;

      let awarded = false;
      if (nowChecked && !alreadyRewarded) {
        const result = addCoin(uid, activity.id);
        awarded = result.awarded;
        if (awarded && typeof onCoinEarned === 'function') onCoinEarned();
      }

      const next = {
        ...prev,
        checked:     { ...prev.checked,     [activity.id]: nowChecked },
        coinAwarded: { ...prev.coinAwarded, [activity.id]: alreadyRewarded || awarded },
      };
      persistState(uid, next);
      return next;
    });
  }, [uid, onCoinEarned]);

  // ── Challenge coin callback (from MovementChallenge) ──────────────────────
  // Called when the timer finishes and a coin is newly awarded.
  const handleChallengeCoin = useCallback(() => {
    // Mark challengesAwarded for the active challenge
    setState((prev) => {
      if (!activeChallenge) return prev;
      const next = {
        ...prev,
        challengesAwarded: { ...prev.challengesAwarded, [activeChallenge]: true },
      };
      persistState(uid, next);
      return next;
    });
    if (typeof onCoinEarned === 'function') onCoinEarned();
  }, [uid, activeChallenge, onCoinEarned]);

  // ── If a challenge is open, render it fullscreen ──────────────────────────
  if (activeChallenge) {
    const challenge = kidsChallenges.find((c) => c.id === activeChallenge);
    if (challenge) {
      return (
        <div className="space-y-3">
          <MovementChallenge
            challenge={challenge}
            uid={uid}
            alreadyDone={challengesAwarded[challenge.id]}
            onClose={() => setActiveChallenge(null)}
            onCoinEarned={handleChallengeCoin}
          />
        </div>
      );
    }
  }

  // ── Main list view ────────────────────────────────────────────────────────
  return (
    <div className="space-y-5">

      {/* ── Header ── */}
      <div className="flex items-center gap-3">
        <button
          onClick={onBack}
          className="text-[13px] text-brand-indigo font-semibold font-display hover:text-brand-indigo/75 transition-colors focus:outline-none focus:ring-2 focus:ring-brand-indigo/40 rounded px-1"
          aria-label="Back to Arogya Play"
        >
          ← Back
        </button>
        <h2 className="text-[18px] font-bold text-on-surface font-display">🌟 Daily Activities</h2>
      </div>

      {/* ── Coin explanation ── */}
      <div
        className="flex items-center gap-2 px-3 py-2 rounded-xl"
        style={{ background: '#FEF9C3', border: '1px solid #FDE68A' }}
      >
        <span style={{ fontSize: 16 }} aria-hidden="true">🪙</span>
        <p style={{ fontSize: 12, color: '#78350F', lineHeight: 1.4 }}>
          Complete each activity to earn <strong>5 coins</strong>. Coins are
          pending until a parent approves them.
        </p>
      </div>

      {/* ── Progress bar ── */}
      <div>
        <div className="flex justify-between items-baseline mb-1">
          <p className="text-[12px] text-on-surface-variant font-body">
            {doneItems} of {totalItems} done today
          </p>
          <p
            className="text-[12px] font-bold font-display tabular-nums"
            style={{ color: '#5856D6' }}
          >
            {progressPct}%
          </p>
        </div>
        <div
          className="w-full rounded-full overflow-hidden"
          style={{ height: 10, background: 'rgba(88,86,214,0.10)' }}
          role="progressbar"
          aria-valuenow={doneItems}
          aria-valuemin={0}
          aria-valuemax={totalItems}
          aria-label={`${doneItems} of ${totalItems} items done today`}
        >
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${progressPct}%`,
              background: allDone
                ? 'linear-gradient(90deg,#4ADE80,#22C55E)'
                : 'linear-gradient(90deg,#706DF2,#5856D6)',
            }}
          />
        </div>
      </div>

      {/* ── All-done celebration ── */}
      {allDone && (
        <div
          className="p-4 text-center rounded-[18px]"
          style={{ background: 'rgba(240,253,244,0.92)', border: '1.5px solid rgba(22,163,74,0.28)' }}
        >
          <p className="text-[26px] mb-1" aria-hidden="true">🎊</p>
          <p className="text-[14px] font-extrabold text-green-800 font-display">
            All done! Your coins are waiting for parent approval.
          </p>
          <p className="text-[12px] text-green-600 font-body mt-0.5">
            Come back tomorrow for a fresh set!
          </p>
        </div>
      )}

      {/* ══════════════════════════════════════════════════════════════════════
          SECTION 1 — Healthy Habits checklist
      ══════════════════════════════════════════════════════════════════════ */}
      <div>
        <p
          className="font-bold mb-3"
          style={{ fontSize: 14, color: '#374151', letterSpacing: '-0.1px' }}
        >
          Healthy Habits
        </p>

        <div className="space-y-3">
          {kidsActivities.map((activity) => {
            const isDone      = checked[activity.id];
            const wasRewarded = coinAwarded[activity.id];

            return (
              <button
                key={activity.id}
                onClick={() => handleToggle(activity)}
                className={[
                  'w-full flex items-center gap-4 px-4 py-4 rounded-2xl border-2',
                  'text-left transition-all duration-200 active:scale-[0.98]',
                  'focus:outline-none focus:ring-2 focus:ring-brand-indigo/50 min-h-[68px]',
                  isDone
                    ? 'bg-green-50/90 border-green-300'
                    : 'bg-white/70 border-white/60 hover:bg-white/90',
                ].join(' ')}
                style={isDone ? {} : { backdropFilter: 'blur(14px)', WebkitBackdropFilter: 'blur(14px)' }}
                role="checkbox"
                aria-checked={isDone}
                aria-label={`${isDone ? 'Uncheck' : 'Check'}: ${activity.label}`}
              >
                {/* Checkbox circle */}
                <div
                  className={[
                    'flex-shrink-0 w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all duration-200',
                    isDone ? 'bg-green-500 border-green-500' : 'bg-white border-on-surface-variant/30',
                  ].join(' ')}
                  aria-hidden="true"
                >
                  {isDone && (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="white" className="w-4 h-4">
                      <path fillRule="evenodd" d="M12.416 3.376a.75.75 0 0 1 .208 1.04l-5 7.5a.75.75 0 0 1-1.154.114l-3-3a.75.75 0 0 1 1.06-1.06l2.353 2.353 4.493-6.74a.75.75 0 0 1 1.04-.207Z" clipRule="evenodd" />
                    </svg>
                  )}
                </div>

                <span className="text-[22px] flex-shrink-0" aria-hidden="true">{activity.emoji}</span>

                <div className="flex-1 min-w-0">
                  <p className={[
                    'text-[13px] font-bold leading-tight font-display',
                    isDone ? 'text-green-800 line-through decoration-green-400' : 'text-on-surface',
                  ].join(' ')}>
                    {activity.label}
                  </p>
                  <p className="text-[11px] text-on-surface-variant mt-0.5 leading-snug font-body">
                    {activity.description}
                  </p>
                </div>

                {/* Coin badge */}
                <span
                  className="flex-shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-full font-display tabular-nums"
                  style={isDone
                    ? { background: 'rgba(22,163,74,0.15)', color: '#15803D', border: '1px solid rgba(22,163,74,0.22)' }
                    : { background: 'rgba(251,191,36,0.15)', color: '#B45309', border: '1px solid rgba(251,191,36,0.28)' }
                  }
                  aria-label={isDone ? 'Coins earned' : '5 coins on completion'}
                >
                  {isDone ? '🪙 ✓' : '+5 🪙'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* ══════════════════════════════════════════════════════════════════════
          SECTION 2 — Movement Challenges
      ══════════════════════════════════════════════════════════════════════ */}
      <div>
        {/* Section heading */}
        <div className="flex items-center gap-2 mb-3">
          <p
            className="font-bold"
            style={{ fontSize: 14, color: '#374151', letterSpacing: '-0.1px' }}
          >
            Movement Challenges
          </p>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              color: '#6B7280',
              background: '#F3F4F6',
              padding: '2px 7px',
              borderRadius: 20,
              textTransform: 'uppercase',
              letterSpacing: '0.06em',
            }}
          >
            Away from screen
          </span>
        </div>

        <div className="space-y-3">
          {kidsChallenges.map((challenge) => {
            const isDone = challengesAwarded[challenge.id];
            const mins   = Math.floor(challenge.durationSec / 60);
            const secs   = challenge.durationSec % 60;
            const durationLabel = secs > 0 ? `${mins}m ${secs}s` : `${mins} min`;

            return (
              <button
                key={challenge.id}
                onClick={() => setActiveChallenge(challenge.id)}
                className={[
                  'w-full flex items-center gap-4 px-4 py-4 rounded-2xl border-2',
                  'text-left transition-all duration-200 active:scale-[0.98]',
                  'focus:outline-none focus:ring-2 min-h-[68px]',
                ].join(' ')}
                style={{
                  background: isDone ? `${challenge.color}0D` : challenge.bgColor,
                  borderColor: isDone ? `${challenge.color}50` : `${challenge.color}25`,
                  outline: 'none',
                }}
                aria-label={`${isDone ? 'Completed: ' : 'Start '}${challenge.label} challenge`}
              >
                {/* Status circle */}
                <div
                  className="flex-shrink-0 w-7 h-7 rounded-full border-2 flex items-center justify-center transition-all duration-200"
                  style={{
                    background: isDone ? challenge.color : 'white',
                    borderColor: isDone ? challenge.color : `${challenge.color}50`,
                  }}
                  aria-hidden="true"
                >
                  {isDone ? (
                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="white" className="w-4 h-4">
                      <path fillRule="evenodd" d="M12.416 3.376a.75.75 0 0 1 .208 1.04l-5 7.5a.75.75 0 0 1-1.154.114l-3-3a.75.75 0 0 1 1.06-1.06l2.353 2.353 4.493-6.74a.75.75 0 0 1 1.04-.207Z" clipRule="evenodd" />
                    </svg>
                  ) : (
                    <svg width="10" height="12" viewBox="0 0 10 12" fill="none">
                      <path d="M1 1l8 5-8 5V1z" fill={challenge.color}/>
                    </svg>
                  )}
                </div>

                <span className="text-[22px] flex-shrink-0" aria-hidden="true">{challenge.emoji}</span>

                <div className="flex-1 min-w-0">
                  <p
                    className="text-[13px] font-bold leading-tight font-display"
                    style={{ color: isDone ? challenge.color : '#111827', textDecoration: isDone ? 'line-through' : 'none' }}
                  >
                    {challenge.label}
                  </p>
                  <p className="text-[11px] text-on-surface-variant mt-0.5 leading-snug font-body">
                    {durationLabel} · away from screen
                  </p>
                </div>

                {/* Badge */}
                <span
                  className="flex-shrink-0 text-[11px] font-semibold px-2.5 py-1 rounded-full tabular-nums"
                  style={isDone
                    ? { background: 'rgba(22,163,74,0.15)', color: '#15803D', border: '1px solid rgba(22,163,74,0.22)' }
                    : { background: `${challenge.color}18`, color: challenge.color, border: `1px solid ${challenge.color}30` }
                  }
                >
                  {isDone ? '🪙 ✓' : '+5 🪙'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <p className="text-[11px] text-center text-on-surface-variant/55 font-body pt-1">
        🔄 Resets at midnight each day
      </p>
    </div>
  );
};

export default HealthActivity;
