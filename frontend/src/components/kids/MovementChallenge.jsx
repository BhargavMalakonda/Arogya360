/**
 * MovementChallenge.jsx
 *
 * Full-screen-ish overlay for a single movement challenge.
 * Three internal phases:
 *
 *   READY   — instruction screen; child reads what to do, taps "Start"
 *   RUNNING — countdown timer; tab-visibility aware (pauses when hidden)
 *   DONE    — celebration + coin confirmation
 *
 * Timer behaviour:
 *   - Counts down only while document.visibilityState === 'visible'.
 *   - Shows a "Paused — tab is hidden" notice when paused.
 *   - The countdown ring is a pure SVG stroke-dashoffset animation driven
 *     by React state — no CSS animation keyframes needed.
 *
 * Coin award:
 *   - addCoin(uid, challenge.id) is called exactly once when the timer
 *     reaches zero.  addCoin is idempotent (once per id per local day),
 *     so a forced re-run does not double-award.
 *   - onCoinEarned() is called only when the coin was actually new
 *     (addCoin returns { awarded: true }).
 *
 * Privacy:
 *   - No camera, microphone, or geolocation is requested or used.
 *   - No external API calls.
 *
 * Props:
 *   challenge    {object}    — a kidsChallenges.js entry
 *   uid          {string}    — Firebase uid or 'guest'
 *   alreadyDone  {boolean}   — true if coin already awarded today (shows
 *                              replay banner instead of hiding entry)
 *   onClose      {function}  — dismiss the overlay (back to activity list)
 *   onCoinEarned {function}  — called with no args when a new coin is awarded
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { addCoin } from '../../lib/kidsProgress';

// ── Phase constants ───────────────────────────────────────────────────────────
const PHASE = { READY: 'ready', RUNNING: 'running', DONE: 'done' };

// ── SVG ring helpers ──────────────────────────────────────────────────────────
const RING_R  = 54;   // px radius of the countdown circle
const RING_C  = 2 * Math.PI * RING_R;   // circumference ≈ 339 px

function ringOffset(remaining, total) {
  // 0 offset = full circle (timer at start); RING_C offset = empty (timer done)
  const fraction = total > 0 ? remaining / total : 0;
  return RING_C * (1 - fraction);
}

// ── Format seconds as M:SS ────────────────────────────────────────────────────
function fmt(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `0:${String(s).padStart(2, '0')}`;
}

// ── Component ─────────────────────────────────────────────────────────────────
const MovementChallenge = ({ challenge, uid, alreadyDone, onClose, onCoinEarned }) => {
  const [phase, setPhase]         = useState(PHASE.READY);
  const [remaining, setRemaining] = useState(challenge.durationSec);
  const [paused, setPaused]       = useState(false);
  const [coinResult, setCoinResult] = useState(null); // 'awarded' | 'already'

  const intervalRef = useRef(null);
  const visibleRef  = useRef(document.visibilityState === 'visible');

  // ── Tab visibility ────────────────────────────────────────────────────────
  useEffect(() => {
    const onVis = () => {
      visibleRef.current = document.visibilityState === 'visible';
      setPaused(!visibleRef.current);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  // ── Countdown ticker ──────────────────────────────────────────────────────
  const stopTicker = useCallback(() => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  }, []);

  const startTicker = useCallback(() => {
    stopTicker();
    intervalRef.current = setInterval(() => {
      // Skip tick if tab hidden
      if (!visibleRef.current) return;

      setRemaining((prev) => {
        if (prev <= 1) {
          // Timer finished — stop interval, go to DONE in next effect
          stopTicker();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  }, [stopTicker]);

  // Watch for remaining → 0 to trigger DONE phase and award coin
  useEffect(() => {
    if (remaining === 0 && phase === PHASE.RUNNING) {
      setPhase(PHASE.DONE);
      const result = addCoin(uid, challenge.id);
      setCoinResult(result.awarded ? 'awarded' : 'already');
      if (result.awarded && typeof onCoinEarned === 'function') {
        onCoinEarned();
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [remaining]);

  // Cleanup on unmount
  useEffect(() => () => stopTicker(), [stopTicker]);

  // ── Handlers ─────────────────────────────────────────────────────────────
  const handleStart = () => {
    setPhase(PHASE.RUNNING);
    setRemaining(challenge.durationSec);
    startTicker();
  };

  // Parent may allow the child to replay (no coin awarded again, but fun)
  const handleReplay = () => {
    setPhase(PHASE.RUNNING);
    setRemaining(challenge.durationSec);
    startTicker();
  };

  // ── Derived ring value ────────────────────────────────────────────────────
  const offset = ringOffset(remaining, challenge.durationSec);

  // ── READY screen ──────────────────────────────────────────────────────────
  if (phase === PHASE.READY) {
    return (
      <div
        className="flex flex-col rounded-3xl overflow-hidden"
        style={{ background: challenge.bgColor, border: `2px solid ${challenge.color}22` }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-4 pt-4 pb-2">
          <button
            onClick={onClose}
            aria-label="Close challenge"
            style={{ background: 'none', border: 'none', fontSize: 13, fontWeight: 600, color: '#6B7280', cursor: 'pointer', padding: '4px 2px' }}
          >
            ← Back
          </button>
          {alreadyDone && (
            <span style={{ fontSize: 11, fontWeight: 600, color: challenge.color, background: `${challenge.color}18`, padding: '3px 9px', borderRadius: 20 }}>
              Done today ✓
            </span>
          )}
        </div>

        {/* Body */}
        <div className="flex flex-col items-center px-6 pb-7 text-center gap-4">
          <span style={{ fontSize: 56 }} aria-hidden="true">{challenge.emoji}</span>

          <div>
            <h3 style={{ fontSize: 20, fontWeight: 800, color: '#111827', letterSpacing: '-0.3px', marginBottom: 4 }}>
              {challenge.label}
            </h3>
            <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.5 }}>
              {challenge.instruction}
            </p>
          </div>

          {/* Duration badge */}
          <div
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 14px',
              borderRadius: 20,
              background: `${challenge.color}15`,
              border: `1.5px solid ${challenge.color}30`,
            }}
          >
            <span style={{ fontSize: 14 }} aria-hidden="true">⏱</span>
            <span style={{ fontSize: 13, fontWeight: 700, color: challenge.color }}>
              {challenge.durationSec >= 60
                ? `${challenge.durationSec / 60} minute${challenge.durationSec / 60 !== 1 ? 's' : ''}`
                : `${challenge.durationSec} seconds`}
            </span>
            <span style={{ fontSize: 11, color: '#9CA3AF', marginLeft: 2 }}>
              · +5 🪙
            </span>
          </div>

          {/* Away-from-screen notice */}
          <div
            style={{
              width: '100%',
              padding: '10px 14px',
              borderRadius: 14,
              background: 'rgba(255,255,255,0.75)',
              border: '1px solid rgba(0,0,0,0.07)',
              fontSize: 12,
              color: '#374151',
              lineHeight: 1.5,
              textAlign: 'left',
            }}
          >
            <strong>📱 Put the phone down</strong> once you tap Start. The timer
            runs in the background. Come back when you're done!
          </div>

          <p style={{ fontSize: 12, color: challenge.color, fontWeight: 600 }}>
            {challenge.readyLine}
          </p>

          {/* Start button */}
          <button
            onClick={handleStart}
            style={{
              width: '100%',
              height: 52,
              borderRadius: 16,
              border: 'none',
              background: challenge.color,
              color: '#FFFFFF',
              fontSize: 16,
              fontWeight: 800,
              cursor: 'pointer',
              letterSpacing: '-0.2px',
              transition: 'transform 100ms',
            }}
            onPointerDown={(e) => { e.currentTarget.style.transform = 'scale(0.97)'; }}
            onPointerUp={(e)   => { e.currentTarget.style.transform = ''; }}
            onPointerLeave={(e) => { e.currentTarget.style.transform = ''; }}
          >
            Start {challenge.emoji}
          </button>
        </div>
      </div>
    );
  }

  // ── RUNNING screen ────────────────────────────────────────────────────────
  if (phase === PHASE.RUNNING) {
    return (
      <div
        className="flex flex-col items-center rounded-3xl overflow-hidden py-6 px-4 gap-5"
        style={{ background: challenge.bgColor, border: `2px solid ${challenge.color}22` }}
      >
        {/* Instruction reminder */}
        <p style={{ fontSize: 13, color: '#6B7280', textAlign: 'center', lineHeight: 1.5, maxWidth: 280 }}>
          {challenge.instruction}
        </p>

        {/* SVG countdown ring */}
        <div style={{ position: 'relative', width: 148, height: 148 }}>
          <svg width="148" height="148" viewBox="0 0 148 148" aria-hidden="true">
            {/* Track */}
            <circle
              cx="74" cy="74" r={RING_R}
              fill="none"
              stroke={`${challenge.color}20`}
              strokeWidth="10"
            />
            {/* Progress arc */}
            <circle
              cx="74" cy="74" r={RING_R}
              fill="none"
              stroke={challenge.color}
              strokeWidth="10"
              strokeLinecap="round"
              strokeDasharray={RING_C}
              strokeDashoffset={offset}
              transform="rotate(-90 74 74)"
              style={{ transition: 'stroke-dashoffset 0.9s linear' }}
            />
          </svg>
          {/* Centre text */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 2,
            }}
          >
            <span
              className="tabular-nums font-bold"
              style={{ fontSize: 32, color: challenge.color, lineHeight: 1 }}
              aria-live="polite"
              aria-atomic="true"
              aria-label={`${remaining} seconds remaining`}
            >
              {fmt(remaining)}
            </span>
            <span style={{ fontSize: 11, color: '#9CA3AF' }}>remaining</span>
          </div>
        </div>

        {/* Pause notice */}
        {paused && (
          <div
            style={{
              padding: '8px 16px',
              borderRadius: 20,
              background: 'rgba(239,68,68,0.10)',
              border: '1px solid rgba(239,68,68,0.25)',
              fontSize: 12,
              fontWeight: 600,
              color: '#DC2626',
            }}
            role="status"
            aria-live="polite"
          >
            ⏸ Paused — come back to this tab to continue
          </div>
        )}

        {/* Encouragement */}
        {!paused && (
          <p style={{ fontSize: 13, fontWeight: 700, color: challenge.color, textAlign: 'center' }}>
            Keep going! You're doing great 💪
          </p>
        )}

        {/* Away-from-screen reminder */}
        <p style={{ fontSize: 11, color: '#9CA3AF', textAlign: 'center' }}>
          📱 You can put the phone down — the timer keeps going!
        </p>
      </div>
    );
  }

  // ── DONE screen ───────────────────────────────────────────────────────────
  if (phase === PHASE.DONE) {
    return (
      <div
        className="flex flex-col items-center rounded-3xl overflow-hidden py-7 px-5 gap-4 text-center"
        style={{ background: challenge.bgColor, border: `2px solid ${challenge.color}22` }}
      >
        <span style={{ fontSize: 56 }} aria-hidden="true">🎉</span>

        <div>
          <h3 style={{ fontSize: 20, fontWeight: 800, color: '#111827', letterSpacing: '-0.3px', marginBottom: 4 }}>
            {challenge.doneLine}
          </h3>
          <p style={{ fontSize: 13, color: '#6B7280', lineHeight: 1.5 }}>
            You completed the {challenge.label} challenge!
          </p>
        </div>

        {/* Coin result */}
        <div
          style={{
            padding: '10px 18px',
            borderRadius: 16,
            background: coinResult === 'awarded' ? '#DCFCE7' : '#F3F4F6',
            border: `1.5px solid ${coinResult === 'awarded' ? 'rgba(22,163,74,0.30)' : '#E5E7EB'}`,
          }}
        >
          {coinResult === 'awarded' ? (
            <p style={{ fontSize: 14, fontWeight: 700, color: '#16A34A' }}>
              🪙 +5 coins earned — pending parent approval!
            </p>
          ) : (
            <p style={{ fontSize: 13, color: '#6B7280' }}>
              Coins already earned today — well done for playing again! 🌟
            </p>
          )}
        </div>

        {/* Actions */}
        <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <button
            onClick={handleReplay}
            style={{
              height: 46,
              borderRadius: 14,
              border: `2px solid ${challenge.color}40`,
              background: 'transparent',
              color: challenge.color,
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Do it again 🔄
          </button>
          <button
            onClick={onClose}
            style={{
              height: 46,
              borderRadius: 14,
              border: 'none',
              background: challenge.color,
              color: '#FFFFFF',
              fontSize: 14,
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Back to Activities
          </button>
        </div>
      </div>
    );
  }

  return null;
};

export default MovementChallenge;
