/**
 * useGameTimer.js
 *
 * React hook that counts game-time only while:
 *   1. `active` prop is true (a game module is open and playing), AND
 *   2. document.visibilityState === 'visible' (tab is in the foreground).
 *
 * Tick interval: 1 second.
 * On each tick, calls addUsedSeconds(uid, 1) and returns the updated state.
 * When the daily limit is reached, sets isLocked=true and the ticker stops.
 *
 * Usage:
 *   const { isLocked, remainingSeconds, usedSeconds, limitSeconds } =
 *     useGameTimer({ uid, active });
 *
 * Props:
 *   uid    {string}  — Firebase uid or 'guest'
 *   active {boolean} — true while HealthGame is mounted and in-play
 *                      (not on the LIST or SCORE screens — caller decides)
 *
 * The hook reads initial state from kidsGameTime.js on mount so it
 * correctly reflects any time already used today.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { addUsedSeconds, getGameTimeState } from '../lib/kidsGameTime';

export function useGameTimer({ uid, active }) {
  // Seed from persisted state so a page reload doesn't reset the display
  const [state, setState] = useState(() => getGameTimeState(uid));
  const tickingRef = useRef(false);
  const intervalRef = useRef(null);

  // Track visibility without re-creating the interval on every change
  const visibleRef = useRef(document.visibilityState === 'visible');

  // Update visibleRef on visibility change — no setState, just a ref
  useEffect(() => {
    const onVisibility = () => {
      visibleRef.current = document.visibilityState === 'visible';
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const tick = useCallback(() => {
    // Skip if tab hidden — time is not consumed while tabbed away
    if (!visibleRef.current) return;

    setState((prev) => {
      // Already locked — stop ticking
      if (prev.isLocked) {
        tickingRef.current = false;
        return prev;
      }
      const next = addUsedSeconds(uid, 1);
      if (next.isLocked) tickingRef.current = false;
      return next;
    });
  }, [uid]);

  useEffect(() => {
    // Clear any existing interval first
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }

    if (!active || state.isLocked) {
      tickingRef.current = false;
      return;
    }

    tickingRef.current = true;
    intervalRef.current = setInterval(tick, 1000);

    return () => {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
      tickingRef.current = false;
    };
  // Re-run only when active or lock status changes.
  // `tick` is stable (useCallback with [uid]).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, state.isLocked]);

  // Also re-read from storage when active flips back on (e.g. user navigates
  // away and comes back — another module may have run time since last render).
  useEffect(() => {
    if (active) {
      setState(getGameTimeState(uid));
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return {
    isLocked:         state.isLocked,
    remainingSeconds: state.remainingSeconds,
    usedSeconds:      state.usedSeconds,
    limitSeconds:     state.limitSeconds,
    limitMinutes:     state.limitMinutes,
  };
}
