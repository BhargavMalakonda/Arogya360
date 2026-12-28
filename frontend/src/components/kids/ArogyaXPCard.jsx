/**
 * ArogyaXPCard.jsx
 *
 * XP progress card:
 *   [Avatar]  [Level name]  ·····  [XP / nextAt XP]
 *             [──────── amber progress bar ────────]
 *
 * Level names have no emoji (badge emoji removed per spec).
 * XP counter is tabular-nums.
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

// ── Component ─────────────────────────────────────────────────────────────────
const ArogyaXPCard = ({ uid, refreshKey = 0 }) => {
  const [progress, setProgress] = useState(() => getProgress(uid));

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

  return (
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

      {/* Level + bar */}
      <div className="flex-1 min-w-0">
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
      </div>
    </div>
  );
};

export default ArogyaXPCard;
