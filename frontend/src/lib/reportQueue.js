/**
 * reportQueue.js
 * ==============
 * IndexedDB-backed queue for offline health-report submissions.
 *
 * Database:  arogya360_offline   (version 2)
 * Object store: pending_reports
 *   keyPath: client_report_id
 *   index:   by_owner  on owner_uid  (used to filter by current user at sync)
 *
 * Records stored per queued item:
 *   {
 *     client_report_id,  // keyPath — backend idempotency key
 *     owner_uid,         // Firebase Auth uid of the user who queued the item
 *     pincode,
 *     category,
 *     urgent_referral,
 *     case_count,
 *     mode,
 *     reported_date,
 *     queued_at,         // ISO timestamp — not sent to backend
 *   }
 *
 * owner_uid is checked at sync time so a report queued by user A is never
 * uploaded under user B's token if B logs in while A's items are still pending.
 *
 * Version history:
 *   v1 — original, no owner_uid index
 *   v2 — added owner_uid field + by_owner index
 */

const DB_NAME    = 'arogya360_offline';
const DB_VERSION = 2;
const STORE_NAME = 'pending_reports';

let _dbPromise = null;

function openDB() {
  if (_dbPromise) return _dbPromise;

  _dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = (event) => {
      const db      = event.target.result;
      const oldVer  = event.oldVersion;

      if (oldVer < 1) {
        // Fresh install
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'client_report_id' });
        store.createIndex('by_owner', 'owner_uid', { unique: false });
      } else if (oldVer < 2) {
        // Upgrade from v1: add the by_owner index.
        // Existing records will have owner_uid === undefined and will be
        // ignored during owner-scoped sync (they upload under any logged-in user,
        // which is the original behaviour — no regression).
        const tx    = event.target.transaction;
        const store = tx.objectStore(STORE_NAME);
        if (!store.indexNames.contains('by_owner')) {
          store.createIndex('by_owner', 'owner_uid', { unique: false });
        }
      }
    };

    req.onsuccess  = () => resolve(req.result);
    req.onerror    = () => { _dbPromise = null; reject(req.error); };
    req.onblocked  = () => {
      console.warn('[reportQueue] IndexedDB open blocked — another tab may hold an old version.');
    };
  });

  return _dbPromise;
}

/**
 * Add a submission to the offline queue.
 *
 * @param {object} payload  Full submission payload including client_report_id.
 * @param {string} ownerUid Firebase Auth uid of the submitting user.
 * @returns {Promise<void>}
 */
export async function enqueue(payload, ownerUid) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req   = store.put({
      ...payload,
      owner_uid:  ownerUid || null,
      queued_at:  new Date().toISOString(),
    });
    req.onsuccess = () => resolve();
    req.onerror   = () => reject(req.error);
  });
}

/**
 * Return all queued submissions for a specific user uid, sorted oldest-first.
 * If ownerUid is null/undefined, returns all items (backward-compat fallback).
 *
 * @param {string|null} ownerUid
 * @returns {Promise<object[]>}
 */
export async function getAllQueued(ownerUid) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);

    let req;
    if (ownerUid && store.indexNames.contains('by_owner')) {
      const idx = store.index('by_owner');
      req = idx.getAll(ownerUid);
    } else {
      req = store.getAll();
    }

    req.onsuccess = () => {
      const records = req.result || [];
      records.sort((a, b) => (a.queued_at || '').localeCompare(b.queued_at || ''));
      resolve(records);
    };
    req.onerror = () => reject(req.error);
  });
}

/**
 * Remove a single queued submission by its client_report_id.
 *
 * @param {string} clientReportId
 * @returns {Promise<void>}
 */
export async function removeQueued(clientReportId) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req   = store.delete(clientReportId);
    req.onsuccess = () => resolve();
    req.onerror   = () => reject(req.error);
  });
}

/**
 * Return the count of items currently in the queue for a specific user.
 * Pass null to count all items.
 *
 * @param {string|null} ownerUid
 * @returns {Promise<number>}
 */
export async function queueCount(ownerUid) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx    = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);

    let req;
    if (ownerUid && store.indexNames.contains('by_owner')) {
      const idx = store.index('by_owner');
      req = idx.count(ownerUid);
    } else {
      req = store.count();
    }

    req.onsuccess = () => resolve(req.result);
    req.onerror   = () => reject(req.error);
  });
}
