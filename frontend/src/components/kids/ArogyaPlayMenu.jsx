/**
 * ArogyaPlayMenu.jsx
 *
 * 2×2 pastel card grid for the Arogya Play hub.
 * Matches the mockup exactly:
 *   - Blue   card: Health Games     (gamepad SVG icon)
 *   - Yellow card: Health Quizzes   (lightbulb SVG icon)
 *   - Green  card: Health Stories   (open book SVG icon)
 *   - Pink   card: Daily Activities (checkmark circle SVG icon) + done/total pill
 *
 * Press-scale animation: active:scale-[0.96] via Tailwind + CSS transition.
 * Inline SVG icons: no image imports, no emoji, matches the mockup style.
 * Daily Activities done/total: read from localStorage on mount and on
 *   activityRefreshKey change so the pill stays current after checking off items.
 *
 * Props:
 *   onSelect           {function}  — called with 'game'|'quiz'|'story'|'activity'
 *   activityRefreshKey {number}    — increment to trigger re-read of activity state
 */

import React, { useEffect, useState } from 'react';
import kidsActivities from '../../data/kidsActivities';
import kidsChallenges from '../../data/kidsChallenges';

// ── localStorage helper — reads uid-scoped activity + challenge state ─────────
import { todayLocalISO } from '../../lib/kidsProgress';

function activityStorageKey(uid) {
  return `kidsActivities_${uid || 'guest'}`;
}

function getActivityProgress(uid) {
  const totalItems = kidsActivities.length + kidsChallenges.length;
  try {
    const raw = localStorage.getItem(activityStorageKey(uid));
    if (!raw) return { done: 0, total: totalItems };
    const data = JSON.parse(raw);
    if (data.lastResetDate !== todayLocalISO()) return { done: 0, total: totalItems };
    const checked           = data.checked           || {};
    const challengesAwarded = data.challengesAwarded || {};
    const checklistDone  = kidsActivities.filter((a) => checked[a.id]           === true).length;
    const challengesDone = kidsChallenges.filter((c) => challengesAwarded[c.id] === true).length;
    return { done: checklistDone + challengesDone, total: totalItems };
  } catch {
    return { done: 0, total: totalItems };
  }
}

// ── Inline SVG icons ──────────────────────────────────────────────────────────

const GamepadIcon = ({ color }) => (
  <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true">
    {/* Controller body */}
    <rect x="3" y="10" width="24" height="13" rx="6" fill={color} opacity="0.9"/>
    {/* Left D-pad */}
    <rect x="7" y="15" width="6" height="2" rx="1" fill="white" opacity="0.9"/>
    <rect x="9" y="13" width="2" height="6" rx="1" fill="white" opacity="0.9"/>
    {/* Right buttons */}
    <circle cx="20" cy="14.5" r="1.3" fill="white" opacity="0.9"/>
    <circle cx="23" cy="16.5" r="1.3" fill="white" opacity="0.9"/>
    <circle cx="20" cy="18.5" r="1.3" fill="white" opacity="0.9"/>
    {/* Cable bumps */}
    <path d="M11 10 Q15 6 19 10" stroke={color} strokeWidth="2" fill="none" opacity="0.7" strokeLinecap="round"/>
  </svg>
);

const LightbulbIcon = ({ color }) => (
  <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true">
    {/* Bulb */}
    <path
      d="M15 5C10.86 5 7.5 8.36 7.5 12.5c0 2.76 1.5 5.17 3.75 6.5V21a1.5 1.5 0 0 0 1.5 1.5h4.5a1.5 1.5 0 0 0 1.5-1.5v-2c2.25-1.33 3.75-3.74 3.75-6.5C22.5 8.36 19.14 5 15 5z"
      fill={color}
      opacity="0.9"
    />
    {/* Base lines */}
    <path d="M12 23.5h6" stroke={color} strokeWidth="1.8" strokeLinecap="round" opacity="0.7"/>
    <path d="M13 25.5h4" stroke={color} strokeWidth="1.8" strokeLinecap="round" opacity="0.6"/>
    {/* Shine */}
    <path d="M12.5 11 Q13.5 9.5 15 9" stroke="white" strokeWidth="1.5" strokeLinecap="round" opacity="0.7"/>
  </svg>
);

const BookIcon = ({ color }) => (
  <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true">
    {/* Left page */}
    <path
      d="M5 7h9v17l-9-2V7z"
      fill={color}
      opacity="0.9"
    />
    {/* Right page */}
    <path
      d="M25 7h-9v17l9-2V7z"
      fill={color}
      opacity="0.75"
    />
    {/* Spine */}
    <rect x="13.5" y="6" width="3" height="18" rx="1.5" fill={color} opacity="0.6"/>
    {/* Lines on left page */}
    <path d="M8 12h5" stroke="white" strokeWidth="1.3" strokeLinecap="round" opacity="0.7"/>
    <path d="M8 15h5" stroke="white" strokeWidth="1.3" strokeLinecap="round" opacity="0.6"/>
    <path d="M8 18h4" stroke="white" strokeWidth="1.3" strokeLinecap="round" opacity="0.5"/>
  </svg>
);

const CheckCircleIcon = ({ color }) => (
  <svg width="30" height="30" viewBox="0 0 30 30" fill="none" aria-hidden="true">
    <circle cx="15" cy="15" r="11" fill={color} opacity="0.9"/>
    <path
      d="M10 15.5l3.5 3.5 6.5-7"
      stroke="white"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

// ── Card definitions ──────────────────────────────────────────────────────────
const CARDS = [
  {
    id: 'game',
    label: 'Health Games',
    sub: 'Play & learn habits',
    bg: '#EFF6FF',         // soft blue
    iconBg: '#DBEAFE',
    iconColor: '#3B82F6',
    labelColor: '#2563EB',
    Icon: GamepadIcon,
  },
  {
    id: 'quiz',
    label: 'Health Quizzes',
    sub: 'Test your knowledge',
    bg: '#FEFCE8',         // soft yellow
    iconBg: '#FEF9C3',
    iconColor: '#EAB308',
    labelColor: '#CA8A04',
    Icon: LightbulbIcon,
  },
  {
    id: 'story',
    label: 'Health Stories',
    sub: 'Interactive adventures',
    bg: '#F0FDF4',         // soft green
    iconBg: '#DCFCE7',
    iconColor: '#22C55E',
    labelColor: '#16A34A',
    Icon: BookIcon,
  },
  {
    id: 'activity',
    label: 'Daily Activities',
    sub: 'Real-world habits',
    bg: '#FFF1F2',         // soft pink/rose
    iconBg: '#FFE4E6',
    iconColor: '#F43F5E',
    labelColor: '#E11D48',
    Icon: CheckCircleIcon,
    showProgress: true,
  },
];

// ── Component ─────────────────────────────────────────────────────────────────
const ArogyaPlayMenu = ({ uid, onSelect, activityRefreshKey = 0 }) => {
  const [activityProgress, setActivityProgress] = useState(() => getActivityProgress(uid));

  useEffect(() => {
    setActivityProgress(getActivityProgress(uid));
  }, [uid, activityRefreshKey]);

  return (
    <div>
      {/* Section heading */}
      <h2
        className="font-bold mb-4"
        style={{
          fontSize: 18,
          color: '#111827',
          letterSpacing: '-0.2px',
        }}
      >
        Today's Play
      </h2>

      {/* 2×2 grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 14,
        }}
      >
        {CARDS.map((card) => {
          const { id, label, sub, bg, iconBg, iconColor, labelColor, Icon, showProgress } = card;

          return (
            <button
              key={id}
              onClick={() => onSelect(id)}
              aria-label={`Open ${label}`}
              style={{
                background: bg,
                border: 'none',
                borderRadius: 20,
                padding: '18px 16px 16px',
                cursor: 'pointer',
                textAlign: 'left',
                position: 'relative',
                // Press animation via CSS — no JS needed
                transition: 'transform 120ms cubic-bezier(0.34, 1.56, 0.64, 1)',
              }}
              onPointerDown={(e) => { e.currentTarget.style.transform = 'scale(0.955)'; }}
              onPointerUp={(e)   => { e.currentTarget.style.transform = 'scale(1)'; }}
              onPointerLeave={(e) => { e.currentTarget.style.transform = 'scale(1)'; }}
            >
              {/* Done/total pill — only on Daily Activities card */}
              {showProgress && (
                <span
                  style={{
                    position: 'absolute',
                    top: 12,
                    right: 12,
                    background: '#F43F5E',
                    color: '#FFFFFF',
                    fontSize: 11,
                    fontWeight: 700,
                    borderRadius: 20,
                    padding: '2px 7px',
                    letterSpacing: '0.2px',
                    // tabular-nums so the numbers don't shift layout
                    fontVariantNumeric: 'tabular-nums',
                    fontFeatureSettings: '"tnum"',
                  }}
                  aria-label={`${activityProgress.done} of ${activityProgress.total} done`}
                >
                  {activityProgress.done}/{activityProgress.total}
                </span>
              )}

              {/* Icon circle */}
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: '50%',
                  background: iconBg,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  marginBottom: 14,
                }}
              >
                <Icon color={iconColor} />
              </div>

              {/* Label */}
              <p
                className="font-bold"
                style={{
                  fontSize: 14,
                  color: labelColor,
                  marginBottom: 3,
                  letterSpacing: '-0.1px',
                  lineHeight: 1.3,
                }}
              >
                {label}
              </p>

              {/* Sub-label */}
              <p
                style={{
                  fontSize: 12,
                  color: '#6B7280',
                  lineHeight: 1.4,
                }}
              >
                {sub}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default ArogyaPlayMenu;
