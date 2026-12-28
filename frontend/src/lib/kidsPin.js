/**
 * kidsPin.js
 *
 * PIN storage and verification for the Arogya Play parent gate.
 *
 * Security model
 * ──────────────
 * Raw PINs are NEVER stored. The only thing written to localStorage is a
 * PBKDF2-derived hash:
 *
 *   key  = PBKDF2(password=PIN, salt=uid+staticSalt, iterations=200_000, hash=SHA-256, keyLen=32)
 *   stored = base64(salt_bytes) + "." + base64(key_bytes)
 *
 * The salt mixes the Firebase uid (user-specific) with a fixed app-level
 * constant so a hash from one account cannot be trivially replayed to another.
 *
 * PBKDF2 runs in WebCrypto (browser native, no library needed). It is async —
 * callers must await hashPin / verifyPin.
 *
 * localStorage key: "kidsPin_<uid>"
 * Value format:     "<base64-salt>.<base64-hash>"   (dot-separated)
 *
 * API
 * ───
 *   isPinSet(uid)                     → bool  (sync, localStorage only)
 *   hashPin(uid, pin)                 → Promise<string>  (hash string to store)
 *   setPin(uid, pin)                  → Promise<void>
 *   verifyPin(uid, pin)               → Promise<bool>
 *   clearPin(uid)                     → void
 *
 * No Firestore, no Firebase Auth, no backend.
 */

// ── Constants ──────────────────────────────────────────────────────────────────
const APP_SALT_SUFFIX  = 'ArogyaPlay_v1';   // bumping this invalidates all stored PINs
const PBKDF2_ITERS     = 200_000;
const PBKDF2_HASH      = 'SHA-256';
const KEY_LEN_BYTES    = 32;
const SALT_LEN_BYTES   = 16;

// ── Storage key ───────────────────────────────────────────────────────────────
function storageKey(uid) {
  return `kidsPin_${uid || 'guest'}`;
}

// ── Base64 helpers ────────────────────────────────────────────────────────────
function bufToB64(buf) {
  return btoa(String.fromCharCode(...new Uint8Array(buf)));
}

function b64ToBuf(b64) {
  const binary = atob(b64);
  const bytes  = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// ── PBKDF2 derivation ─────────────────────────────────────────────────────────
/**
 * Derives a 32-byte key from (pin, salt, uid) using PBKDF2-SHA-256.
 * @param {string} pin        — 4-digit string
 * @param {Uint8Array} salt   — random salt bytes
 * @param {string} uid        — Firebase uid; mixed into the password to make
 *                              hashes user-specific even with identical PINs
 * @returns {Promise<ArrayBuffer>}
 */
async function deriveKey(pin, salt, uid) {
  const enc      = new TextEncoder();
  // Mix uid into the password so identical PINs across accounts produce
  // different derived keys.
  const password = enc.encode(pin + '|' + (uid || 'guest') + '|' + APP_SALT_SUFFIX);

  const baseKey = await crypto.subtle.importKey(
    'raw',
    password,
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  return crypto.subtle.deriveBits(
    {
      name:       'PBKDF2',
      salt,
      iterations: PBKDF2_ITERS,
      hash:       PBKDF2_HASH,
    },
    baseKey,
    KEY_LEN_BYTES * 8,
  );
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Returns true if a PIN hash exists for this uid (synchronous).
 * @param {string} uid
 * @returns {boolean}
 */
export function isPinSet(uid) {
  try {
    return !!localStorage.getItem(storageKey(uid));
  } catch {
    return false;
  }
}

/**
 * Derives and returns the storable hash string for a PIN.
 * Exported so callers can generate and immediately store a hash.
 * @param {string} uid
 * @param {string} pin   — 4-digit string
 * @returns {Promise<string>}  "<base64-salt>.<base64-hash>"
 */
export async function hashPin(uid, pin) {
  const saltBytes = crypto.getRandomValues(new Uint8Array(SALT_LEN_BYTES));
  const keyBuf    = await deriveKey(pin, saltBytes, uid);
  return `${bufToB64(saltBytes.buffer)}.${bufToB64(keyBuf)}`;
}

/**
 * Hashes and persists the PIN for this uid.
 * @param {string} uid
 * @param {string} pin   — 4-digit string
 * @returns {Promise<void>}
 */
export async function setPin(uid, pin) {
  const stored = await hashPin(uid, pin);
  localStorage.setItem(storageKey(uid), stored);
}

/**
 * Verifies a candidate PIN against the stored hash.
 * Returns false (not throw) if no PIN is set or on any error.
 * @param {string} uid
 * @param {string} pin   — candidate 4-digit string
 * @returns {Promise<boolean>}
 */
export async function verifyPin(uid, pin) {
  try {
    const stored = localStorage.getItem(storageKey(uid));
    if (!stored) return false;

    const dotIdx = stored.indexOf('.');
    if (dotIdx < 0) return false;

    const saltBuf    = b64ToBuf(stored.slice(0, dotIdx));
    const storedHash = stored.slice(dotIdx + 1);

    const candidateBuf  = await deriveKey(pin, new Uint8Array(saltBuf), uid);
    const candidateHash = bufToB64(candidateBuf);

    // Constant-time string comparison via XOR of char codes
    // Both are base64 so same length when derived from same params.
    if (candidateHash.length !== storedHash.length) return false;
    let diff = 0;
    for (let i = 0; i < candidateHash.length; i++) {
      diff |= candidateHash.charCodeAt(i) ^ storedHash.charCodeAt(i);
    }
    return diff === 0;
  } catch {
    return false;
  }
}

/**
 * Removes the stored PIN for this uid (e.g. after a successful "forgot PIN"
 * re-auth so the user can set a new one).
 * @param {string} uid
 */
export function clearPin(uid) {
  try {
    localStorage.removeItem(storageKey(uid));
  } catch {
    // silent
  }
}
