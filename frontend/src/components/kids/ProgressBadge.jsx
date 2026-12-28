/**
 * ProgressBadge.jsx
 *
 * Healthy Hero XP progress indicator.
 * Used by any screen that wants to surface the user's current level + bar.
 *
 * Uses the uid-scoped progress API from kidsProgress.js.
 * Badge level names have no emoji (removed per spec).
 *
 * Props:
 *   uid        {string}  — Firebase uid (or 'guest')
 *   refreshKey {number}  — increment to trigger a re-read from localStorage
 */

import React, { useEffect, useState } from 'react';
import {
  getProgress,
  getBadgeForXp,
  getXpFraction,
  BADGE_LEVELS,
} from '../../lib/kidsProgress';

const ProgressBadge = ({ uid = 'guest', refreshKey = 0 }) => {
  const [progress, setProgress] = useState(() => getProgress(uid));

  useEffect(() => {
    setProgress(getProgress(uid));
  }, [uid, refreshKey]);

  const { totalXp, categoryXp } = progress;
  const badge    = getBadgeForXp(totalXp);
  const fraction = getXpFraction(totalXp);
  const pct      = Math.round(fraction * 100);

  const pointsToNext = badge.nextAt !== null ? badge.nextAt - totalXp : null;

  const earnedCategories = Object.entries(categoryXp || {}).filter(([, pts]) => pts > 0);

  return (
    <div
      style={{
        background: 'rgba(255,251,235,0.92)',
        backdropFilter: 'blur(18px) saturate(160%)',
        WebkitBackdropFilter: 'blur(18px) saturate(160%)',
        border: '1.5px solid rgba(251,191,36,0.35)',
        borderRadius: '18px',
        boxShadow: '0 4px 20px rgba(251,191,36,0.15), 0 1px 6px rgba(30,31,59,0.04)',
      }}
      className="flex flex-col gap-3 px-5 py-4"
      role="region"
      aria-label="Arogya Play XP progress"
    >
      {/* Badge row */}
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[14px] font-bold text-amber-800 leading-tight font-display">
            {badge.label}
          </p>
          <p className="text-[12px] text-amber-600 font-body tabular-nums">
            {totalXp} XP earned
          </p>
        </div>

        {pointsToNext !== null ? (
          <p className="text-[11px] text-amber-500 text-right font-body leading-snug">
            {pointsToNext} XP to{' '}
            <span className="font-bold text-amber-700">
              {BADGE_LEVELS[BADGE_LEVELS.findIndex((b) => b.label === badge.label) + 1]?.label}
            </span>
          </p>
        ) : (
          <p className="text-[11px] text-amber-600 font-bold text-right font-display">
            Max Rank! 🎉
          </p>
        )}
      </div>

      {/* Progress bar */}
      <div>
        <div
          className="w-full rounded-full h-3 overflow-hidden"
          style={{ background: 'rgba(251,191,36,0.20)' }}
          role="progressbar"
          aria-valuenow={pct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Progress to next badge: ${pct}%`}
        >
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{
              width: `${pct}%`,
              background: 'linear-gradient(90deg, #F59E0B 0%, #FCD34D 100%)',
            }}
          />
        </div>
        <div className="flex justify-between mt-1">
          <span className="text-[10px] text-amber-400 font-body tabular-nums">{badge.minXp} XP</span>
          <span className="text-[10px] text-amber-400 font-body tabular-nums">
            {badge.nextAt !== null ? `${badge.nextAt} XP` : '🏆'}
          </span>
        </div>
      </div>

      {/* Per-category breakdown */}
      {earnedCategories.length > 0 && (
        <div
          className="flex flex-wrap gap-2 pt-1"
          style={{ borderTop: '1px solid rgba(251,191,36,0.20)' }}
        >
          {earnedCategories.map(([cat, pts]) => {
            const ICONS = { game: '🎮', quiz: '💡', story: '📖' };
            return (
              <span
                key={cat}
                className="flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] text-amber-700 font-body tabular-nums"
                style={{
                  background: 'rgba(251,191,36,0.15)',
                  border: '1px solid rgba(251,191,36,0.25)',
                }}
              >
                <span aria-hidden="true">{ICONS[cat] || '⭐'}</span>
                {pts} XP
              </span>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default ProgressBadge;
