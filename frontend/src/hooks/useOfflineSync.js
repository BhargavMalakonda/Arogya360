/**
 * useOfflineSync.js
 * =================
 * React hook that manages:
 *   1. Live connectivity state (isOnline)
 *   2. Pending-queue count (pendingCount) — scoped to the current user
 *   3. Auto-sync on reconnect / app foreground — only uploads items
 *      belonging to the currently-signed-in user
 *   4. "N reports synced" confirmation message
 *
 * User isolation:
 *   getAllQueued(uid) and queueCount(uid) filter the IndexedDB store by
 *   owner_uid so a report queued by user A is never uploaded under user B's
 *   token if B logs in while A's items are still pending.
 *
 * Parameters:
 *   apiFetchFn    — auth-aware fetch helper (async function)
 *   onSyncSuccess — optional callback after each successful batch
 *   currentUid    — Firebase Auth uid of the currently signed-in user
 *
 * Returns:
 *   { isOnline, pendingCount, syncMessage, refreshPending }
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getAllQueued, queueCount, removeQueued } from '../lib/reportQueue';

const SYNC_MESSAGE_TTL = 4000;

export function useOfflineSync(apiFetchFn, onSyncSuccess, currentUid) {
  const [isOnline,     setIsOnline]     = useState(navigator.onLine);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncMessage,  setSyncMessage]  = useState('');

  const syncingRef  = useRef(false);
  const msgTimerRef = useRef(null);

  // ── Refresh pending count scoped to current user ──────────────────────────
  const refreshPending = useCallback(async () => {
    try {
      const n = await queueCount(currentUid || null);
      setPendingCount(n);
    } catch {
      setPendingCount(0);
    }
  }, [currentUid]);

  // ── Sync loop — uploads only items owned by currentUid ───────────────────
  const syncQueue = useCallback(async () => {
    if (!navigator.onLine) return;
    if (syncingRef.current) return;
    syncingRef.current = true;

    let synced = 0;

    try {
      // Only fetch items belonging to the current user.
      const items = await getAllQueued(currentUid || null);
      if (items.length === 0) {
        syncingRef.current = false;
        return;
      }

      for (const item of items) {
        // Strip queue-internal fields before posting.
        // eslint-disable-next-line no-unused-vars
        const { queued_at: _qa, owner_uid: _ou, ...payload } = item;

        try {
          const res = await apiFetchFn('/api/reports', {
            method: 'POST',
            body:   JSON.stringify(payload),
          });

          if (res.ok || res.status === 200 || res.status === 201) {
            await removeQueued(item.client_report_id);
            synced++;
          } else if (res.status === 422) {
            console.warn('[useOfflineSync] Removing invalid queued record (422):', item.client_report_id);
            await removeQueued(item.client_report_id);
          }
          // 401/403/5xx — leave in queue, retry on next trigger.
        } catch {
          // Network failure on this item — leave in queue.
        }
      }
    } catch (err) {
      console.error('[useOfflineSync] syncQueue error:', err);
    } finally {
      syncingRef.current = false;
    }

    await refreshPending();

    if (synced > 0) {
      const msg = `${synced} report${synced !== 1 ? 's' : ''} synced`;
      setSyncMessage(msg);
      if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
      msgTimerRef.current = setTimeout(() => setSyncMessage(''), SYNC_MESSAGE_TTL);
      if (typeof onSyncSuccess === 'function') onSyncSuccess(synced);
    }
  }, [apiFetchFn, onSyncSuccess, currentUid, refreshPending]);

  // ── Event listeners ───────────────────────────────────────────────────────
  useEffect(() => {
    const handleOnline     = () => { setIsOnline(true);  syncQueue(); };
    const handleOffline    = () => { setIsOnline(false); };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        setIsOnline(navigator.onLine);
        if (navigator.onLine) syncQueue();
      }
    };
    const handleFocus = () => { setIsOnline(navigator.onLine); if (navigator.onLine) syncQueue(); };

    window.addEventListener('online',  handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', handleFocus);

    refreshPending().then(() => { if (navigator.onLine) syncQueue(); });

    return () => {
      window.removeEventListener('online',  handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', handleFocus);
      if (msgTimerRef.current) clearTimeout(msgTimerRef.current);
    };
  }, [syncQueue, refreshPending]);

  return { isOnline, pendingCount, syncMessage, refreshPending };
}
