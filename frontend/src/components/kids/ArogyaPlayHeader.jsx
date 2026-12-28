/**
 * ArogyaPlayHeader.jsx
 *
 * Top header row for the Arogya Play page.
 *
 * Layout:
 *   [Title + subtitle]  ·····  [🪙 coin pill]  [🔒 Parents pill]
 *
 * Coin pill: shows total coins (pending + approved) for the uid.
 *   Tapping opens the "Rewards coming soon" info sheet.
 * Parents pill: 🔒 icon + "Parents" — opens the full PIN-gated parent area.
 *
 * Props:
 *   uid        {string}   — Firebase uid (or 'guest')
 *   user       {object}   — Firebase Auth user object (passed to ParentGate for re-auth)
 *   refreshKey {number}   — increment to re-read coin count from localStorage
 *   onApprove  {function} — called when parent approves coins (bubbles to KidsZone)
 */

import React, { useEffect, useState } from 'react';
import { getTotalCoins } from '../../lib/kidsProgress';
import ParentGate from './ParentGate';

// ── Rewards info sheet ────────────────────────────────────────────────────────
const RewardsModal = ({ coins, onClose }) => (
  <div
    className="fixed inset-0 z-50 flex items-end justify-center"
    style={{ background: 'rgba(0,0,0,0.32)' }}
    onClick={onClose}
    role="dialog"
    aria-modal="true"
    aria-label="Coin rewards info"
  >
    <div
      className="w-full max-w-[430px] rounded-t-3xl px-6 pt-7 pb-10 text-center"
      style={{ background: '#FFFFFF' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="mx-auto mb-5 rounded-full" style={{ width: 36, height: 4, background: '#E0E0E0' }} />
      <div className="flex justify-center mb-3">
        <span style={{ fontSize: 48 }} aria-hidden="true">🪙</span>
      </div>
      <h2 className="font-bold mb-1" style={{ fontSize: 20, color: '#1A1A1A', letterSpacing: '-0.3px' }}>
        Rewards Coming Soon!
      </h2>
      {coins > 0 && (
        <p className="mb-2 font-semibold tabular-nums" style={{ fontSize: 14, color: '#92400E' }}>
          You have {coins} coin{coins !== 1 ? 's' : ''} waiting.
        </p>
      )}
      <p className="mb-6" style={{ fontSize: 14, color: '#6B7280', lineHeight: 1.5 }}>
        Coins are awarded for completing daily activities. They stay{' '}
        <strong>pending</strong> until a parent approves them from the Parent
        Area. Very soon you'll be able to redeem them for fun surprises!
      </p>
      <button
        onClick={onClose}
        className="w-full py-3 rounded-2xl font-semibold transition-all active:scale-95"
        style={{ background: '#F59E0B', color: '#FFFFFF', fontSize: 15, border: 'none', cursor: 'pointer' }}
      >
        Got it!
      </button>
    </div>
  </div>
);

// ── Component ─────────────────────────────────────────────────────────────────
const ArogyaPlayHeader = ({ uid, user, refreshKey = 0, onApprove }) => {
  const [coins, setCoins]               = useState(0);
  const [showRewards, setShowRewards]   = useState(false);
  const [showParents, setShowParents]   = useState(false);

  useEffect(() => {
    setCoins(getTotalCoins(uid));
  }, [uid, refreshKey]);

  // After parent approves coins, refresh the coin counter immediately
  const handleApprove = () => {
    setCoins(getTotalCoins(uid));
    if (typeof onApprove === 'function') onApprove();
  };

  return (
    <>
      <div className="flex items-start justify-between">
        {/* Title + subtitle */}
        <div>
          <h1
            className="font-bold leading-tight"
            style={{ fontSize: 26, color: '#1A1A1A', letterSpacing: '-0.4px', fontFamily: 'inherit' }}
          >
            Arogya Play
          </h1>
          <p style={{ fontSize: 13, color: '#9CA3AF', marginTop: 2 }}>
            Learn healthy habits
          </p>
        </div>

        {/* Pills */}
        <div className="flex items-center gap-2 mt-1">
          {/* Coin pill */}
          <button
            onClick={() => setShowRewards(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all active:scale-95 focus:outline-none"
            style={{ background: '#FEF3C7', border: '1.5px solid #FDE68A', cursor: 'pointer' }}
            aria-label={`${coins} coins — tap to learn about rewards`}
          >
            <span style={{ fontSize: 16 }} aria-hidden="true">🪙</span>
            <span className="font-bold tabular-nums" style={{ fontSize: 14, color: '#92400E' }}>
              {coins}
            </span>
          </button>

          {/* Parents pill */}
          <button
            onClick={() => setShowParents(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full transition-all active:scale-95 focus:outline-none"
            style={{ background: '#F3F4F6', border: '1.5px solid #E5E7EB', cursor: 'pointer' }}
            aria-label="Open parent area"
          >
            <svg width="13" height="13" viewBox="0 0 14 16" fill="none" aria-hidden="true">
              <rect x="2" y="7" width="10" height="8" rx="2" fill="#9CA3AF"/>
              <path d="M4 7V5a3 3 0 0 1 6 0v2" stroke="#9CA3AF" strokeWidth="1.5" fill="none" strokeLinecap="round"/>
            </svg>
            <span className="font-semibold" style={{ fontSize: 13, color: '#6B7280' }}>
              Parents
            </span>
          </button>
        </div>
      </div>

      {/* Modals */}
      {showRewards && (
        <RewardsModal coins={coins} onClose={() => setShowRewards(false)} />
      )}
      {showParents && (
        <ParentGate
          uid={uid}
          user={user}
          onClose={() => setShowParents(false)}
          onApprove={handleApprove}
        />
      )}
    </>
  );
};

export default ArogyaPlayHeader;
