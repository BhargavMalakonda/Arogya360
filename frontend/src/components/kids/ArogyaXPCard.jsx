/**
 * ArogyaXPCard.jsx
 *
 * XP progress card:
 *   [Avatar]  [Level name]  ·····  [XP / nextAt XP]
 *             [──────── amber progress bar ────────]
 *             [X XP to <next level>]
 *
 * Tapping the card opens a bottom sheet listing all levels and a note
 * that levels show learning progress only.
 *
 * Level names have no emoji. XP numbers are tabular-nums.
 *
 * Props:
 *   uid        {string}  — Firebase uid (or 'guest')
 *   refreshKey {number}  — increment to re-read from localStorage
 */

import React, { useEffect, useState } from 'react';
import {
  getProgress,
  getBadgeForXp,
  getXpFraction,
  BADGE_LEVELS,
} from '../../lib/kidsProgress';

// ── Inline SVG avatar ─────────────────────────────────────────────────────────
const ChildAvatar = () => (
  <svg
    width="52"
    height="52"
    viewBox="0 0 52 52"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="Child avatar"
    role="img"
  >
    <circle cx="26" cy="26" r="26" fill="#FDE68A" />
    <ellipse cx="26" cy="16" rx="13" ry="9" fill="#78350F" />
    <ellipse cx="13" cy="20" rx="4" ry="6" fill="#78350F" />
    <ellipse cx="39" cy="20" rx="4" ry="6" fill="#78350F" />
    <ellipse cx="26" cy="27" rx="13" ry="13" fill="#FBBF24" />
    <circle cx="21" cy="25" r="2.2" fill="#1C1917" />
    <circle cx="31" cy="25" r="2.2" fill="#1C1917" />
    <circle cx="22" cy="24.3" r="0.8" fill="white" />
    <circle cx="32" cy="24.3" r="0.8" fill="white" />
    <ellipse cx="18" cy="29" rx="2.5" ry="1.5" fill="#FCA5A5" opacity="0.7" />
    <ellipse cx="34" cy="29" rx="2.5" ry="1.5" fill="#FCA5A5" opacity="0.7" />
    <path d="M20 31 Q26 36 32 31" stroke="#92400E" strokeWidth="1.8" strokeLinecap="round" fill="none" />
  </svg>
);

// ── Level list bottom sheet ───────────────────────────────────────────────────
const LevelSheet = ({ currentLabel, onClose }) => (
  <div
    className="fixed inset-0 z-50 flex items-end justify-center"
    style={{ background: 'rgba(0,0,0,0.32)' }}
    onClick={onClose}
    role="dialog"
    aria-modal="true"
    aria-label="All levels"
  >
    <div
      className="w-full max-w-[430px] rounded-t-3xl px-5 pt-5 pb-10"
      style={{ background: '#FFFFFF' }}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Handle */}
      <div className="mx-auto mb-5 rounded-full" style={{ width: 36, height: 4, background: '#E5E7EB' }} />

      <h2 className="font-bold mb-1" style={{ fontSize: 18, color: '#111827', letterSpacing: '-0.3px' }}>
        Learning Levels
      </h2>
      <p className="mb-5" style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.5 }}>
        Levels show how much you've played and learned — they don't measure how smart or healthy you are. Every activity is what counts!
      </p>

      <div className="space-y-2">
        {BADGE_LEVELS.map((level, i) => {
          const isCurrent = level.label === currentLabel;
          const isMax     = level.nextAt === null;
          return (
            <div
              key={level.label}
              className="flex items-center justify-between px-4 py-3 rounded-2xl"
              style={{
                background: isCurrent ? '#FEF3C7' : '#F9FAFB',
                border: `1.5px solid ${isCurrent ? '#FDE68A' : '#F3F4F6'}`,
              }}
              aria-current={isCurrent ? 'true' : undefined}
            >
              <div className="flex items-center gap-3">
                {/* Step number */}
                <span
                  className="tabular-nums font-bold flex-shrink-0"
                  style={{
                    width: 24,
                    height: 24,
                    borderRadius: '50%',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 11,
                    background: isCurrent ? '#F59E0B' : '#E5E7EB',
                    color: isCurrent ? '#FFFFFF' : '#6B7280',
                  }}
                >
                  {i + 1}
                </span>
                <span
                  className="font-semibold"
                  style={{ fontSize: 14, color: isCurrent ? '#92400E' : '#374151' }}
                >
                  {level.label}
                  {isCurrent && (
                    <span style={{ fontSize: 11, color: '#B45309', marginLeft: 6 }}>← you're here</span>
                  )}
                </span>
              </div>
              <span
                className="tabular-nums"
                style={{ fontSize: 12, color: '#9CA3AF' }}
              >
                {isMax ? `${level.minXp}+ XP` : `${level.minXp}–${level.nextAt} XP`}
              </span>
            </div>
          );
        })}
      </div>

      <button
        onClick={onClose}
        className="w-full mt-5 py-3 rounded-2xl font-semibold"
        style={{ background: '#F3F4F6', color: '#374151', fontSize: 15, border: 'none', cursor: 'pointer' }}
      >
        Got it
      </button>
    </div>
  </div>
);

// ── Component ─────────────────────────────────────────────────────────────────
const ArogyaXPCard = ({ uid, refreshKey = 0 }) => {
  const [progress, setProgress]     = useState(() => getProgress(uid));
  const [showLevels, setShowLevels] = useState(false);

  useEffect(() => {
    setProgress(getProgress(uid));
  }, [uid, refreshKey]);

  const { totalXp } = progress;
  const badge    = getBadgeForXp(totalXp);
  const fraction = getXpFraction(totalXp);
  const pct      = Math.round(fraction * 100);
  const xpLabel  = badge.nextAt !== null
    ? `${totalXp} / ${badge.nextAt} XP`
    : `${totalXp} XP · Max!`;

  // "X XP to <next level name>" line
  const nextBadge       = BADGE_LEVELS[BADGE_LEVELS.findIndex((b) => b.label === badge.label) + 1];
  const xpToNext        = badge.nextAt !== null ? badge.nextAt - totalXp : 0;
  const xpToNextLabel   = nextBadge
    ? `${xpToNext} XP to ${nextBadge.label}`
    : 'Maximum level reached!';

  return (
    <>
      <button
        onClick={() => setShowLevels(true)}
        className="w-full text-left"
        aria-label="View all levels"
        style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
      >
        <div
          className="flex items-center gap-4 px-4 py-4 rounded-2xl"
          style={{
            background: '#FFFFFF',
            boxShadow: '0 2px 12px rgba(0,0,0,0.07)',
            border: '1px solid #F3F4F6',
          }}
          role="region"
          aria-label="Your Arogya Play XP progress"
        >
          {/* Avatar */}
          <div
            className="flex-shrink-0 rounded-full overflow-hidden"
            style={{
              width: 56,
              height: 56,
              background: '#FEF3C7',
              border: '2.5px solid #FDE68A',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
            aria-hidden="true"
          >
            <ChildAvatar />
          </div>

          {/* Level + bar + next-level hint */}
          <div className="flex-1 min-w-0">
            {/* Level name + XP counter */}
            <div className="flex items-center justify-between mb-2">
              <span
                className="font-bold"
                style={{ fontSize: 15, color: '#111827', letterSpacing: '-0.2px' }}
              >
                {badge.label}
              </span>
              <span
                className="tabular-nums font-semibold"
                style={{ fontSize: 13, color: '#6B7280' }}
              >
                {xpLabel}
              </span>
            </div>

            {/* Progress bar */}
            <div
              className="w-full rounded-full overflow-hidden"
              style={{ height: 10, background: '#FEF3C7' }}
              role="progressbar"
              aria-valuenow={pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`XP progress: ${pct}%`}
            >
              <div
                className="h-full rounded-full transition-all duration-500"
                style={{
                  width: `${Math.max(4, pct)}%`,
                  background: 'linear-gradient(90deg, #F59E0B 0%, #FBBF24 100%)',
                }}
              />
            </div>

            {/* XP to next level */}
            <p
              className="tabular-nums mt-1.5"
              style={{ fontSize: 11, color: '#B45309' }}
            >
              {xpToNextLabel}
            </p>
          </div>
        </div>
      </button>

      {showLevels && (
        <LevelSheet
          currentLabel={badge.label}
          onClose={() => setShowLevels(false)}
        />
      )}
    </>
  );
};

export default ArogyaXPCard;
