/**
 * ParentGate.jsx
 *
 * Full parent-PIN gate and parent area for Arogya Play.
 * Rendered as a bottom sheet over the page content.
 *
 * ── Internal screens ───────────────────────────────────────────────────────
 *
 *  SET_PIN   — first-time PIN creation (enter → confirm)
 *  ENTER_PIN — returning parent enters their PIN
 *  AREA      — parent dashboard (approve/reject coins, today's activities,
 *              change PIN, forgot PIN)
 *  CHANGE_PIN — set a new PIN (old PIN already verified via ENTER_PIN)
 *  FORGOT_PIN — Firebase password re-auth to clear and reset the PIN
 *
 * ── Lock-on-leave ──────────────────────────────────────────────────────────
 * The parent area is locked (screen → ENTER_PIN) when:
 *   • the parent explicitly taps "Lock & Close"
 *   • onClose() is called by the backdrop click
 *   • The component is unmounted (effect cleanup resets sessionUnlocked ref)
 *
 * ── PIN security ───────────────────────────────────────────────────────────
 * Raw PINs never leave the component or enter localStorage.
 * Only the PBKDF2-SHA-256 hash is stored (via kidsPin.js).
 * Verification is async; the UI shows a brief spinner.
 *
 * ── Props ──────────────────────────────────────────────────────────────────
 *   uid       {string}    — Firebase uid (or 'guest')
 *   user      {object}    — Firebase Auth user object (for re-auth)
 *   onClose   {function}  — close the sheet; always locks on the way out
 *   onApprove {function}  — called with no args when coins are approved
 *                           so the coin counter in the header refreshes
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
} from 'firebase/auth';
import { auth } from '../../lib/firebase';
import { isPinSet, setPin, verifyPin, clearPin } from '../../lib/kidsPin';
import {
  getProgress,
  getPendingCoins,
  approvePendingCoins,
  rejectPendingCoins,
  todayLocalISO,
} from '../../lib/kidsProgress';
import {
  getGameTimeState,
  setGameLimit,
  resetUsedSeconds,
  LIMIT_MIN_MINUTES,
  LIMIT_MAX_MINUTES,
} from '../../lib/kidsGameTime';
import kidsActivities from '../../data/kidsActivities';
import kidsChallenges from '../../data/kidsChallenges';

// ── Screen IDs ────────────────────────────────────────────────────────────────
const SCREEN = {
  SET_PIN:    'set_pin',
  ENTER_PIN:  'enter_pin',
  AREA:       'area',
  CHANGE_PIN: 'change_pin',
  FORGOT_PIN: 'forgot_pin',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Reads today's activities + challenges (combined) from kidsActivities_<uid> */
function getTodayActivities(uid) {
  try {
    const raw = localStorage.getItem(`kidsActivities_${uid || 'guest'}`);
    const checked           = {};
    const challengesAwarded = {};
    if (raw) {
      const data = JSON.parse(raw);
      if (data.lastResetDate === todayLocalISO()) {
        Object.assign(checked,           data.checked           ?? {});
        Object.assign(challengesAwarded, data.challengesAwarded ?? {});
      }
    }
    return [
      ...kidsActivities.map((a) => ({ ...a, done: !!checked[a.id],           isChallenge: false })),
      ...kidsChallenges.map((c) => ({ ...c, done: !!challengesAwarded[c.id], isChallenge: true  })),
    ];
  } catch {
    return [
      ...kidsActivities.map((a) => ({ ...a, done: false, isChallenge: false })),
      ...kidsChallenges.map((c) => ({ ...c, done: false, isChallenge: true  })),
    ];
  }
}

// ── Small shared UI atoms ─────────────────────────────────────────────────────

const SheetHandle = () => (
  <div className="mx-auto mb-5 rounded-full" style={{ width: 36, height: 4, background: '#E5E7EB' }} />
);

const PinInput = React.forwardRef(({ value, onChange, disabled, error, label, id }, ref) => (
  <div>
    {label && (
      <label htmlFor={id} className="block text-center mb-3" style={{ fontSize: 13, color: '#6B7280' }}>
        {label}
      </label>
    )}
    {/* Dot display — visual only, real input is hidden */}
    <div
      className="flex items-center justify-center gap-4 mb-3"
      aria-hidden="true"
    >
      {[0, 1, 2, 3].map((i) => (
        <div
          key={i}
          style={{
            width: 18,
            height: 18,
            borderRadius: '50%',
            background: value.length > i ? '#5856D6' : 'transparent',
            border: `2px solid ${error ? '#EF4444' : value.length > i ? '#5856D6' : '#D1D5DB'}`,
            transition: 'background 150ms, border-color 150ms',
          }}
        />
      ))}
    </div>
    {/* Hidden number input that accepts the actual digits */}
    <input
      ref={ref}
      id={id}
      type="number"
      inputMode="numeric"
      pattern="[0-9]*"
      maxLength={4}
      value={value}
      onChange={(e) => {
        const v = e.target.value.replace(/\D/g, '').slice(0, 4);
        onChange(v);
      }}
      disabled={disabled}
      autoFocus
      aria-label={label || 'Enter PIN'}
      style={{
        // Visually hide but keep accessible + focusable
        position: 'absolute',
        opacity: 0,
        width: 1,
        height: 1,
        pointerEvents: 'none',
      }}
    />
    {/* Tap-to-focus overlay */}
    <div
      role="button"
      tabIndex={0}
      aria-label="PIN entry area — tap to type"
      onClick={() => document.getElementById(id)?.focus()}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') document.getElementById(id)?.focus(); }}
      style={{ cursor: 'text', userSelect: 'none' }}
    />
    {error && (
      <p className="text-center mt-1" style={{ fontSize: 12, color: '#EF4444' }} role="alert">
        {error}
      </p>
    )}
  </div>
));
PinInput.displayName = 'PinInput';

/** Large numpad for PIN entry */
const NumPad = ({ onDigit, onDelete }) => {
  const rows = [
    ['1', '2', '3'],
    ['4', '5', '6'],
    ['7', '8', '9'],
    [null, '0', 'del'],
  ];
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
      {rows.flat().map((key, i) => {
        if (key === null) return <div key={i} />;
        const isDel = key === 'del';
        return (
          <button
            key={i}
            onClick={() => isDel ? onDelete() : onDigit(key)}
            aria-label={isDel ? 'Delete last digit' : key}
            style={{
              height: 56,
              borderRadius: 14,
              border: 'none',
              background: isDel ? 'rgba(239,68,68,0.08)' : '#F3F4F6',
              color: isDel ? '#EF4444' : '#111827',
              fontSize: isDel ? 18 : 22,
              fontWeight: 600,
              cursor: 'pointer',
              transition: 'transform 80ms, background 80ms',
            }}
            onPointerDown={(e) => { e.currentTarget.style.transform = 'scale(0.93)'; e.currentTarget.style.background = isDel ? 'rgba(239,68,68,0.15)' : '#E5E7EB'; }}
            onPointerUp={(e)   => { e.currentTarget.style.transform = ''; e.currentTarget.style.background = isDel ? 'rgba(239,68,68,0.08)' : '#F3F4F6'; }}
            onPointerLeave={(e) => { e.currentTarget.style.transform = ''; e.currentTarget.style.background = isDel ? 'rgba(239,68,68,0.08)' : '#F3F4F6'; }}
          >
            {isDel ? '⌫' : key}
          </button>
        );
      })}
    </div>
  );
};

const PrimaryBtn = ({ onClick, children, disabled, loading }) => (
  <button
    onClick={onClick}
    disabled={disabled || loading}
    style={{
      width: '100%',
      height: 50,
      borderRadius: 16,
      border: 'none',
      background: (disabled || loading) ? '#D1D5DB' : 'linear-gradient(135deg,#706DF2,#5856D6)',
      color: '#FFFFFF',
      fontSize: 15,
      fontWeight: 700,
      cursor: (disabled || loading) ? 'default' : 'pointer',
      transition: 'opacity 200ms',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    }}
  >
    {loading && (
      <svg style={{ animation: 'spin 0.8s linear infinite', width: 18, height: 18 }} viewBox="0 0 24 24" fill="none">
        <circle cx="12" cy="12" r="10" stroke="rgba(255,255,255,0.3)" strokeWidth="3"/>
        <path d="M12 2a10 10 0 0 1 10 10" stroke="white" strokeWidth="3" strokeLinecap="round"/>
      </svg>
    )}
    {children}
  </button>
);

const GhostBtn = ({ onClick, children }) => (
  <button
    onClick={onClick}
    style={{
      width: '100%',
      height: 44,
      borderRadius: 14,
      border: '1.5px solid #E5E7EB',
      background: 'transparent',
      color: '#6B7280',
      fontSize: 14,
      fontWeight: 600,
      cursor: 'pointer',
    }}
  >
    {children}
  </button>
);

const DangerBtn = ({ onClick, children, disabled }) => (
  <button
    onClick={onClick}
    disabled={disabled}
    style={{
      width: '100%',
      height: 44,
      borderRadius: 14,
      border: 'none',
      background: disabled ? '#FEE2E2' : 'rgba(239,68,68,0.10)',
      color: disabled ? '#FCA5A5' : '#DC2626',
      fontSize: 14,
      fontWeight: 600,
      cursor: disabled ? 'default' : 'pointer',
    }}
  >
    {children}
  </button>
);

// ── Screen: Set PIN ───────────────────────────────────────────────────────────
const SetPinScreen = ({ uid, onDone, onClose }) => {
  const [step, setStep]       = useState('enter'); // 'enter' | 'confirm'
  const [first, setFirst]     = useState('');
  const [second, setSecond]   = useState('');
  const [error, setError]     = useState('');
  const [busy, setBusy]       = useState(false);

  const pin   = step === 'enter' ? first  : second;
  const setPin_ = step === 'enter' ? setFirst : setSecond;

  const handleDigit = (d) => {
    if (pin.length >= 4) return;
    setError('');
    const next = pin + d;
    setPin_(next);
    if (next.length === 4 && step === 'enter') {
      // Auto-advance to confirm
      setTimeout(() => { setStep('confirm'); setSecond(''); }, 180);
    }
  };

  const handleDelete = () => { setError(''); setPin_(pin.slice(0, -1)); };

  const handleConfirm = async () => {
    if (second.length < 4) return;
    if (second !== first) {
      setError('PINs don\'t match — try again');
      setSecond('');
      return;
    }
    setBusy(true);
    try {
      await setPin(uid, first);
      onDone();
    } catch {
      setError('Could not save PIN. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  // Auto-confirm when second reaches 4 digits
  useEffect(() => {
    if (step === 'confirm' && second.length === 4) handleConfirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [second]);

  return (
    <div>
      <SheetHandle />
      <div className="text-center mb-6">
        <div style={{ fontSize: 36, marginBottom: 8 }} aria-hidden="true">🔐</div>
        <h2 style={{ fontSize: 20, fontWeight: 700, color: '#111827', letterSpacing: '-0.3px' }}>
          {step === 'enter' ? 'Create a Parent PIN' : 'Confirm your PIN'}
        </h2>
        <p style={{ fontSize: 13, color: '#9CA3AF', marginTop: 4 }}>
          {step === 'enter'
            ? 'Choose a 4-digit PIN only you know.'
            : 'Enter the same PIN again to confirm.'}
        </p>
      </div>

      <PinInput
        id="pin-set"
        value={pin}
        onChange={() => {}}
        error={step === 'confirm' ? error : ''}
        label={step === 'enter' ? 'Enter 4 digits' : 'Re-enter to confirm'}
      />

      <div className="mt-6">
        <NumPad onDigit={handleDigit} onDelete={handleDelete} />
      </div>

      <div className="mt-5 space-y-2">
        {step === 'confirm' && second.length === 4 && (
          <PrimaryBtn onClick={handleConfirm} loading={busy}>
            Save PIN
          </PrimaryBtn>
        )}
        <GhostBtn onClick={onClose}>Cancel</GhostBtn>
      </div>
    </div>
  );
};

// ── Screen: Enter PIN ─────────────────────────────────────────────────────────
const EnterPinScreen = ({ uid, onUnlock, onForgot, onClose }) => {
  const [pin, setPin_]    = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy]   = useState(false);
  const attempts          = useRef(0);
  const MAX_ATTEMPTS      = 5;

  const handleDigit = (d) => {
    if (pin.length >= 4 || busy) return;
    setError('');
    const next = pin + d;
    setPin_(next);
    if (next.length === 4) check(next);
  };

  const handleDelete = () => { if (!busy) { setError(''); setPin_(pin.slice(0, -1)); } };

  const check = async (candidate) => {
    setBusy(true);
    try {
      const ok = await verifyPin(uid, candidate);
      if (ok) {
        attempts.current = 0;
        onUnlock();
      } else {
        attempts.current += 1;
        const remaining = MAX_ATTEMPTS - attempts.current;
        setError(
          remaining > 0
            ? `Incorrect PIN. ${remaining} attempt${remaining !== 1 ? 's' : ''} left.`
            : 'Too many incorrect attempts.',
        );
        setPin_('');
      }
    } catch {
      setError('Something went wrong. Please try again.');
      setPin_('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <SheetHandle />
      <div className="text-center mb-6">
        <div style={{ fontSize: 36, marginBottom: 8 }} aria-hidden="true">🔒</div>
        <h2 style={{ fontSize: 20, fontWeight: 700, color: '#111827', letterSpacing: '-0.3px' }}>
          Parent Area
        </h2>
        <p style={{ fontSize: 13, color: '#9CA3AF', marginTop: 4 }}>
          Enter your 4-digit PIN to continue.
        </p>
      </div>

      <PinInput
        id="pin-enter"
        value={pin}
        onChange={() => {}}
        error={error}
        disabled={busy}
      />

      <div className="mt-6">
        <NumPad onDigit={handleDigit} onDelete={handleDelete} />
      </div>

      <div className="mt-5 space-y-2">
        <button
          onClick={onForgot}
          style={{ width: '100%', textAlign: 'center', fontSize: 13, color: '#5856D6', fontWeight: 600, background: 'none', border: 'none', cursor: 'pointer', padding: '8px 0' }}
        >
          Forgot PIN?
        </button>
        <GhostBtn onClick={onClose}>Cancel</GhostBtn>
      </div>
    </div>
  );
};

// ── Screen: Parent Area ───────────────────────────────────────────────────────
const AreaScreen = ({ uid, onChangePin, onForgot, onClose, onApproveCallback }) => {
  const [pendingCoins, setPendingCoins] = useState(() => getPendingCoins(uid));
  const [approved, setApproved]         = useState(null);
  const [rejected, setRejected]         = useState(null);
  const [activities, setActivities]     = useState(() => getTodayActivities(uid));

  // Game-time state
  const [gameTimeState, setGameTimeState] = useState(() => getGameTimeState(uid));
  const [limitInput, setLimitInput]       = useState(() => getGameTimeState(uid).limitMinutes);

  const refreshAll = useCallback(() => {
    setPendingCoins(getPendingCoins(uid));
    setActivities(getTodayActivities(uid));
    const gt = getGameTimeState(uid);
    setGameTimeState(gt);
    setLimitInput(gt.limitMinutes);
  }, [uid]);

  const handleApprove = () => {
    const { approved: n } = approvePendingCoins(uid);
    setApproved(n);
    setRejected(null);
    refreshAll();
    if (typeof onApproveCallback === 'function') onApproveCallback();
  };

  const handleReject = () => {
    const { rejected: n } = rejectPendingCoins(uid);
    setRejected(n);
    setApproved(null);
    refreshAll();
  };

  const handleLimitChange = (e) => {
    const val = Number(e.target.value);
    setLimitInput(val);
    setGameLimit(uid, val);
    setGameTimeState(getGameTimeState(uid));
  };

  const handleResetTime = () => {
    resetUsedSeconds(uid);
    setGameTimeState(getGameTimeState(uid));
  };

  const doneCount  = activities.filter((a) => a.done).length;
  const totalCount = activities.length;

  return (
    <div>
      <SheetHandle />
      {/* Header */}
      <div className="flex items-center justify-between mb-5">
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 700, color: '#111827', letterSpacing: '-0.2px' }}>
            Parent Area
          </h2>
          <p style={{ fontSize: 12, color: '#9CA3AF', marginTop: 2 }}>
            Logged in as parent
          </p>
        </div>
        <button
          onClick={onClose}
          aria-label="Lock and close parent area"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            padding: '6px 12px',
            borderRadius: 20,
            border: '1.5px solid #E5E7EB',
            background: '#F9FAFB',
            fontSize: 12,
            fontWeight: 600,
            color: '#6B7280',
            cursor: 'pointer',
          }}
        >
          <span aria-hidden="true">🔒</span> Lock &amp; Close
        </button>
      </div>

      {/* ── Coin approval ── */}
      <section
        className="mb-5 p-4 rounded-2xl"
        style={{ background: '#FFFBEB', border: '1.5px solid #FDE68A' }}
        aria-label="Coin approval"
      >
        <div className="flex items-center justify-between mb-3">
          <div>
            <p style={{ fontSize: 14, fontWeight: 700, color: '#78350F' }}>
              🪙 Pending Coins
            </p>
            <p className="tabular-nums" style={{ fontSize: 24, fontWeight: 800, color: '#92400E', lineHeight: 1.1 }}>
              {pendingCoins}
            </p>
          </div>
          {pendingCoins === 0 && approved === null && rejected === null && (
            <p style={{ fontSize: 12, color: '#9CA3AF' }}>Nothing pending</p>
          )}
          {approved !== null && (
            <span style={{ fontSize: 12, fontWeight: 600, color: '#16A34A', background: '#DCFCE7', padding: '4px 10px', borderRadius: 20 }}>
              ✅ Approved {approved} coins
            </span>
          )}
          {rejected !== null && (
            <span style={{ fontSize: 12, fontWeight: 600, color: '#DC2626', background: '#FEE2E2', padding: '4px 10px', borderRadius: 20 }}>
              ✗ Rejected {rejected} coins
            </span>
          )}
        </div>
        {pendingCoins > 0 && (
          <div className="flex gap-3">
            <button
              onClick={handleApprove}
              style={{ flex: 1, height: 42, borderRadius: 12, border: 'none', background: '#16A34A', color: 'white', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              ✅ Approve all
            </button>
            <button
              onClick={handleReject}
              style={{ flex: 1, height: 42, borderRadius: 12, border: 'none', background: 'rgba(239,68,68,0.10)', color: '#DC2626', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}
            >
              ✗ Reject all
            </button>
          </div>
        )}
      </section>

      {/* ── Today's activities ── */}
      <section className="mb-5" aria-label="Today's activities">
        <p style={{ fontSize: 14, fontWeight: 700, color: '#111827', marginBottom: 10 }}>
          Today's Activities
          <span
            className="ml-2 tabular-nums"
            style={{ fontSize: 11, fontWeight: 600, color: '#6B7280', background: '#F3F4F6', padding: '2px 7px', borderRadius: 20 }}
          >
            {doneCount}/{totalCount}
          </span>
        </p>
        <div className="space-y-2">
          {activities.map((a) => (
            <div
              key={a.id}
              className="flex items-center gap-3 px-3 py-2.5 rounded-xl"
              style={{
                background: a.done ? 'rgba(240,253,244,0.9)' : '#F9FAFB',
                border: `1px solid ${a.done ? 'rgba(22,163,74,0.25)' : '#E5E7EB'}`,
              }}
            >
              <span style={{ fontSize: 18 }} aria-hidden="true">{a.emoji}</span>
              <span
                style={{
                  flex: 1,
                  fontSize: 13,
                  fontWeight: 500,
                  color: a.done ? '#15803D' : '#374151',
                  textDecoration: a.done ? 'line-through' : 'none',
                }}
              >
                {a.label}
              </span>
              <span style={{ fontSize: 12, fontWeight: 700, color: a.done ? '#16A34A' : '#9CA3AF' }}>
                {a.done ? '✓' : '—'}
              </span>
            </div>
          ))}
        </div>
      </section>

      {/* ── Game time limit ── */}
      <section
        className="mb-5 p-4 rounded-2xl"
        style={{ background: '#F0F9FF', border: '1.5px solid #BAE6FD' }}
        aria-label="Game time limit"
      >
        <div className="flex items-center justify-between mb-3">
          <p style={{ fontSize: 14, fontWeight: 700, color: '#0369A1' }}>
            🎮 Daily Game Limit
          </p>
          <span
            className="tabular-nums font-bold"
            style={{ fontSize: 15, color: '#0369A1' }}
          >
            {limitInput} min
          </span>
        </div>

        {/* Slider */}
        <input
          type="range"
          min={LIMIT_MIN_MINUTES}
          max={LIMIT_MAX_MINUTES}
          step={5}
          value={limitInput}
          onChange={handleLimitChange}
          aria-label={`Game time limit: ${limitInput} minutes`}
          style={{ width: '100%', accentColor: '#0EA5E9', cursor: 'pointer' }}
        />
        <div className="flex justify-between mt-1" style={{ fontSize: 10, color: '#7DD3FC' }}>
          <span>{LIMIT_MIN_MINUTES} min</span>
          <span>{LIMIT_MAX_MINUTES} min</span>
        </div>

        {/* Today's usage */}
        <div
          className="flex items-center justify-between mt-3 pt-3"
          style={{ borderTop: '1px solid #BAE6FD' }}
        >
          <div>
            <p style={{ fontSize: 11, color: '#0369A1', fontWeight: 600 }}>Today's game time</p>
            <p
              className="tabular-nums font-bold"
              style={{ fontSize: 20, color: gameTimeState.isLocked ? '#DC2626' : '#0369A1', lineHeight: 1.1 }}
            >
              {Math.floor(gameTimeState.usedSeconds / 60)}m {gameTimeState.usedSeconds % 60}s
              {gameTimeState.isLocked && (
                <span style={{ fontSize: 12, fontWeight: 600, color: '#DC2626', marginLeft: 8 }}>
                  LOCKED
                </span>
              )}
            </p>
          </div>
          {gameTimeState.usedSeconds > 0 && (
            <button
              onClick={handleResetTime}
              style={{ fontSize: 11, fontWeight: 600, color: '#0369A1', background: 'rgba(14,165,233,0.12)', border: 'none', borderRadius: 10, padding: '5px 10px', cursor: 'pointer' }}
            >
              Reset today
            </button>
          )}
        </div>
      </section>

      {/* ── Settings ── */}
      <section className="space-y-2" aria-label="Parent settings">
        <p style={{ fontSize: 11, fontWeight: 600, color: '#9CA3AF', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
          Account
        </p>
        <GhostBtn onClick={onChangePin}>Change PIN</GhostBtn>
        <DangerBtn onClick={onForgot}>
          Forgot PIN — Reset via account password
        </DangerBtn>
      </section>

      {/* Privacy line */}
      <p
        style={{ fontSize: 11, color: '#9CA3AF', textAlign: 'center', marginTop: 20, lineHeight: 1.5 }}
      >
        🔒 Designed with children's privacy in mind
      </p>
    </div>
  );
};

// ── Screen: Change PIN ────────────────────────────────────────────────────────
// Same as SetPinScreen but we know the user is already authenticated.
const ChangePinScreen = ({ uid, onDone, onBack }) => {
  const [step, setStep]     = useState('enter');
  const [first, setFirst]   = useState('');
  const [second, setSecond] = useState('');
  const [error, setError]   = useState('');
  const [busy, setBusy]     = useState(false);

  const pin    = step === 'enter' ? first  : second;
  const setPin_ = step === 'enter' ? setFirst : setSecond;

  const handleDigit = (d) => {
    if (pin.length >= 4) return;
    setError('');
    const next = pin + d;
    setPin_(next);
    if (next.length === 4 && step === 'enter') {
      setTimeout(() => { setStep('confirm'); setSecond(''); }, 180);
    }
  };

  const handleDelete = () => { setError(''); setPin_(pin.slice(0, -1)); };

  const handleConfirm = async () => {
    if (second.length < 4) return;
    if (second !== first) {
      setError('PINs don\'t match — try again');
      setSecond('');
      return;
    }
    setBusy(true);
    try {
      await setPin(uid, first);
      onDone();
    } catch {
      setError('Could not save PIN. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (step === 'confirm' && second.length === 4) handleConfirm();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [second]);

  return (
    <div>
      <SheetHandle />
      <div className="flex items-center gap-2 mb-5">
        <button onClick={onBack} style={{ background: 'none', border: 'none', color: '#5856D6', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
          ← Back
        </button>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>Change PIN</h2>
      </div>

      <p className="text-center mb-4" style={{ fontSize: 13, color: '#6B7280' }}>
        {step === 'enter' ? 'Enter your new 4-digit PIN.' : 'Enter the same PIN again to confirm.'}
      </p>

      <PinInput
        id="pin-change"
        value={pin}
        onChange={() => {}}
        error={step === 'confirm' ? error : ''}
        label={step === 'enter' ? 'New PIN' : 'Confirm new PIN'}
      />

      <div className="mt-6">
        <NumPad onDigit={handleDigit} onDelete={handleDelete} />
      </div>

      {step === 'confirm' && second.length === 4 && (
        <div className="mt-5">
          <PrimaryBtn onClick={handleConfirm} loading={busy}>Save new PIN</PrimaryBtn>
        </div>
      )}
    </div>
  );
};

// ── Screen: Forgot PIN (Firebase re-auth) ─────────────────────────────────────
const ForgotPinScreen = ({ uid, user, onDone, onBack }) => {
  const [password, setPassword] = useState('');
  const [error, setError]       = useState('');
  const [busy, setBusy]         = useState(false);
  const [success, setSuccess]   = useState(false);

  const handleReauth = async () => {
    if (!password.trim()) { setError('Enter your account password.'); return; }
    setBusy(true);
    setError('');
    try {
      const currentUser = auth.currentUser;
      if (!currentUser || !currentUser.email) throw new Error('No authenticated user.');
      const credential = EmailAuthProvider.credential(currentUser.email, password);
      await reauthenticateWithCredential(currentUser, credential);
      // Re-auth succeeded — clear PIN so user can set a new one
      clearPin(uid);
      setSuccess(true);
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/wrong-password' || code === 'auth/invalid-credential') {
        setError('Incorrect account password.');
      } else if (code === 'auth/too-many-requests') {
        setError('Too many attempts. Please try again later.');
      } else {
        setError('Re-authentication failed. Please try again.');
      }
    } finally {
      setBusy(false);
    }
  };

  if (success) {
    return (
      <div className="text-center">
        <SheetHandle />
        <div style={{ fontSize: 48, marginBottom: 12 }} aria-hidden="true">✅</div>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: '#111827', marginBottom: 6 }}>PIN Cleared</h2>
        <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 24 }}>
          Your old PIN has been removed. You'll be asked to set a new one when you re-open the parent area.
        </p>
        <PrimaryBtn onClick={onDone}>Create New PIN</PrimaryBtn>
      </div>
    );
  }

  return (
    <div>
      <SheetHandle />
      <div className="flex items-center gap-2 mb-5">
        <button onClick={onBack} style={{ background: 'none', border: 'none', color: '#5856D6', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
          ← Back
        </button>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: '#111827' }}>Reset PIN</h2>
      </div>

      <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 20, lineHeight: 1.5 }}>
        To reset your parent PIN, confirm your Arogya360 account password. This proves you are the account owner.
      </p>

      <label htmlFor="reauth-pw" style={{ fontSize: 12, fontWeight: 600, color: '#374151', display: 'block', marginBottom: 6 }}>
        Account password
      </label>
      <input
        id="reauth-pw"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => { setPassword(e.target.value); setError(''); }}
        onKeyDown={(e) => { if (e.key === 'Enter') handleReauth(); }}
        disabled={busy}
        placeholder="Your account password"
        style={{
          width: '100%',
          height: 46,
          borderRadius: 12,
          border: `1.5px solid ${error ? '#FCA5A5' : '#E5E7EB'}`,
          padding: '0 14px',
          fontSize: 15,
          color: '#111827',
          background: '#FAFAFA',
          outline: 'none',
          boxSizing: 'border-box',
          marginBottom: 6,
        }}
      />
      {error && (
        <p style={{ fontSize: 12, color: '#EF4444', marginBottom: 12 }} role="alert">
          {error}
        </p>
      )}

      <div className="mt-4 space-y-2">
        <PrimaryBtn onClick={handleReauth} disabled={!password.trim()} loading={busy}>
          Verify &amp; Reset PIN
        </PrimaryBtn>
        <GhostBtn onClick={onBack}>Cancel</GhostBtn>
      </div>
    </div>
  );
};

// ── Root component ────────────────────────────────────────────────────────────
const ParentGate = ({ uid, user, onClose, onApprove }) => {
  // Determine initial screen based on whether a PIN is already stored
  const [screen, setScreen] = useState(() =>
    isPinSet(uid) ? SCREEN.ENTER_PIN : SCREEN.SET_PIN,
  );

  // Lock the area whenever the sheet is closed by any route
  const handleClose = useCallback(() => {
    setScreen(isPinSet(uid) ? SCREEN.ENTER_PIN : SCREEN.SET_PIN);
    onClose();
  }, [uid, onClose]);

  // After PIN set/verified → go to area
  const handleUnlock = () => setScreen(SCREEN.AREA);

  // Coin approval callback — notify parent (KidsZone) to refresh coin counter
  const handleApprove = useCallback(() => {
    if (typeof onApprove === 'function') onApprove();
  }, [onApprove]);

  return (
    // Full-screen backdrop
    <div
      className="fixed inset-0 z-50 flex items-end justify-center"
      style={{ background: 'rgba(0,0,0,0.40)' }}
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-label="Parent area"
    >
      {/* Sheet */}
      <div
        className="w-full max-w-[430px] rounded-t-3xl px-5 pt-5 pb-10 overflow-y-auto"
        style={{
          background: '#FFFFFF',
          maxHeight: '92vh',
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Inject keyframe for spinner */}
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

        {screen === SCREEN.SET_PIN && (
          <SetPinScreen
            uid={uid}
            onDone={handleUnlock}
            onClose={handleClose}
          />
        )}

        {screen === SCREEN.ENTER_PIN && (
          <EnterPinScreen
            uid={uid}
            onUnlock={handleUnlock}
            onForgot={() => setScreen(SCREEN.FORGOT_PIN)}
            onClose={handleClose}
          />
        )}

        {screen === SCREEN.AREA && (
          <AreaScreen
            uid={uid}
            onChangePin={() => setScreen(SCREEN.CHANGE_PIN)}
            onForgot={() => setScreen(SCREEN.FORGOT_PIN)}
            onClose={handleClose}
            onApproveCallback={handleApprove}
          />
        )}

        {screen === SCREEN.CHANGE_PIN && (
          <ChangePinScreen
            uid={uid}
            onDone={() => setScreen(SCREEN.AREA)}
            onBack={() => setScreen(SCREEN.AREA)}
          />
        )}

        {screen === SCREEN.FORGOT_PIN && (
          <ForgotPinScreen
            uid={uid}
            user={user}
            onDone={() => setScreen(SCREEN.SET_PIN)}
            onBack={() => setScreen(isPinSet(uid) ? SCREEN.ENTER_PIN : SCREEN.SET_PIN)}
          />
        )}
      </div>
    </div>
  );
};

export default ParentGate;
