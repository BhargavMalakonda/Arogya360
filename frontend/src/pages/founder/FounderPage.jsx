/**
 * FounderPage.jsx  —  /founder
 * ----------------------------
 * Platform-admin dashboard. Uses /api/platform/hospitals endpoints only.
 * No report contents are shown.
 *
 * Features:
 *   - List hospitals: name, admin email, contributors used/limit, active status
 *   - Create hospital: name, admin email, limit (default 5);
 *     then sends a Firebase password-reset email to the new admin
 *   - Resend setup email (sendPasswordResetEmail)
 *   - Change contributor limit (inline)
 *   - Enable / disable hospital with a confirmation step
 *
 * Error handling:
 *   - Duplicate email (409) shown clearly
 *   - Email-not-sent shown as a warning (account still created)
 *   - Network / server errors shown inline
 *
 * No new libraries. No Firestore.rules changes.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../../context/AuthContext';
import { auth } from '../../lib/firebase';
import { sendPasswordResetEmail } from 'firebase/auth';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

// ── Inline SVG icons ──────────────────────────────────────────────────────────
const IcHospital = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>
    <polyline points="9 22 9 12 15 12 15 22"/>
  </svg>
);
const IcPlus = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
  </svg>
);
const IcRefresh = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="23 4 23 10 17 10"/>
    <path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/>
  </svg>
);
const IcMail = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="2" y="4" width="20" height="16" rx="2"/>
    <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>
  </svg>
);
const IcEdit = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/>
    <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/>
  </svg>
);
const IcCheck = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <polyline points="20 6 9 17 4 12"/>
  </svg>
);
const IcX = () => (
  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
  </svg>
);
const IcLogout = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
    <polyline points="16 17 21 12 16 7"/>
    <line x1="21" y1="12" x2="9" y2="12"/>
  </svg>
);

// ── Auth-aware fetch ──────────────────────────────────────────────────────────
async function apiFetch(path, options = {}) {
  const token = await auth.currentUser.getIdToken();
  return fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
}

// ── Small shared components ───────────────────────────────────────────────────
const Spinner = ({ size = 16 }) => (
  <svg
    className="animate-spin"
    width={size} height={size}
    viewBox="0 0 24 24" fill="none"
    aria-hidden="true"
  >
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
  </svg>
);

const Badge = ({ active }) => (
  <span style={{
    display: 'inline-flex', alignItems: 'center',
    padding: '2px 8px', borderRadius: 999,
    fontSize: 11, fontWeight: 600,
    background: active ? '#d1fae5' : '#fee2e2',
    color:      active ? '#065f46' : '#991b1b',
  }}>
    {active ? 'Active' : 'Disabled'}
  </span>
);

const ErrorMsg = ({ msg }) => msg ? (
  <p role="alert" style={{
    fontSize: 12, color: '#b91c1c', marginTop: 4,
    padding: '6px 10px', background: '#fef2f2',
    borderRadius: 8, border: '1px solid #fca5a5',
  }}>{msg}</p>
) : null;

const SuccessMsg = ({ msg }) => msg ? (
  <p role="status" style={{
    fontSize: 12, color: '#065f46', marginTop: 4,
    padding: '6px 10px', background: '#d1fae5',
    borderRadius: 8, border: '1px solid #6ee7b7',
  }}>{msg}</p>
) : null;

const WarnMsg = ({ msg }) => msg ? (
  <p role="alert" style={{
    fontSize: 12, color: '#92400e', marginTop: 4,
    padding: '6px 10px', background: '#fffbeb',
    borderRadius: 8, border: '1px solid #fcd34d',
  }}>{msg}</p>
) : null;

// ── Main component ────────────────────────────────────────────────────────────
export default function FounderPage() {
  const { logout } = useAuth();

  // ── Hospitals list state ────────────────────────────────────────────────
  const [hospitals, setHospitals]       = useState([]);
  const [listLoading, setListLoading]   = useState(true);
  const [listError, setListError]       = useState('');

  // ── Create form state ───────────────────────────────────────────────────
  const [showCreate, setShowCreate]     = useState(false);
  const [createName, setCreateName]     = useState('');
  const [createEmail, setCreateEmail]   = useState('');
  const [createLimit, setCreateLimit]   = useState(5);
  const [creating, setCreating]         = useState(false);
  const [createError, setCreateError]   = useState('');
  const [createWarn, setCreateWarn]     = useState('');
  const [createOk, setCreateOk]         = useState('');

  // ── Per-row action state (keyed by org_id) ──────────────────────────────
  // limitEditing: org_id → { value, saving, error }
  const [limitEditing, setLimitEditing] = useState({});
  // resendState: org_id → { loading, ok, error }
  const [resendState, setResendState]   = useState({});
  // confirmDisable: org_id → true (pending confirmation)
  const [confirmDisable, setConfirmDisable] = useState({});
  // statusSaving: org_id → true
  const [statusSaving, setStatusSaving] = useState({});

  // ── Load hospitals ────────────────────────────────────────────────────
  const loadHospitals = useCallback(async () => {
    setListLoading(true);
    setListError('');
    try {
      const res = await apiFetch('/api/platform/hospitals');
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      const data = await res.json();
      setHospitals(data.hospitals || []);
    } catch (err) {
      setListError('Could not load hospitals. ' + err.message);
    } finally {
      setListLoading(false);
    }
  }, []);

  useEffect(() => { loadHospitals(); }, [loadHospitals]);

  // ── Create hospital ────────────────────────────────────────────────────
  const handleCreate = async (e) => {
    e.preventDefault();
    setCreateError('');
    setCreateWarn('');
    setCreateOk('');
    setCreating(true);

    let createdEmail = createEmail.trim();
    try {
      const res = await apiFetch('/api/platform/hospitals', {
        method: 'POST',
        body: JSON.stringify({
          name:              createName.trim(),
          admin_email:       createdEmail,
          contributor_limit: Number(createLimit),
        }),
      });

      const body = await res.json();

      if (res.status === 409) {
        setCreateError(
          body.detail?.includes('already exists')
            ? `That email is already registered as a hospital admin. Use a different address.`
            : (body.detail || 'Conflict — could not create hospital.')
        );
        return;
      }
      if (!res.ok) {
        setCreateError(body.detail || `Server error ${res.status}`);
        return;
      }

      // Try to send password reset email via Firebase client SDK.
      let emailSent = false;
      try {
        await sendPasswordResetEmail(auth, createdEmail);
        emailSent = true;
      } catch (emailErr) {
        // Account created but email failed — warn, don't block.
        console.warn('[FounderPage] sendPasswordResetEmail failed:', emailErr.message);
      }

      if (emailSent) {
        setCreateOk(`Hospital "${body.name}" created. Setup email sent to ${createdEmail}.`);
      } else {
        setCreateOk(`Hospital "${body.name}" created.`);
        setCreateWarn(
          `Setup email could not be sent to ${createdEmail}. ` +
          `Use "Resend setup email" once the account is active.`
        );
      }

      // Reset form and reload list.
      setCreateName('');
      setCreateEmail('');
      setCreateLimit(5);
      setShowCreate(false);
      await loadHospitals();

    } finally {
      setCreating(false);
    }
  };

  // ── Resend setup email ────────────────────────────────────────────────
  const handleResend = async (orgId, adminEmail) => {
    setResendState(s => ({ ...s, [orgId]: { loading: true, ok: '', error: '' } }));
    try {
      await sendPasswordResetEmail(auth, adminEmail);
      setResendState(s => ({ ...s, [orgId]: { loading: false, ok: 'Setup email sent.', error: '' } }));
    } catch (err) {
      setResendState(s => ({
        ...s,
        [orgId]: {
          loading: false,
          ok: '',
          error: `Could not send email: ${err.message}`,
        },
      }));
    }
  };

  // ── Change contributor limit ───────────────────────────────────────────
  const startLimitEdit = (orgId, currentLimit) => {
    setLimitEditing(s => ({ ...s, [orgId]: { value: currentLimit, saving: false, error: '' } }));
  };
  const cancelLimitEdit = (orgId) => {
    setLimitEditing(s => { const n = { ...s }; delete n[orgId]; return n; });
  };
  const saveLimitEdit = async (orgId) => {
    const val = Number(limitEditing[orgId]?.value);
    if (!val || val < 1) {
      setLimitEditing(s => ({ ...s, [orgId]: { ...s[orgId], error: 'Limit must be at least 1.' } }));
      return;
    }
    setLimitEditing(s => ({ ...s, [orgId]: { ...s[orgId], saving: true, error: '' } }));
    try {
      const res = await apiFetch(`/api/platform/hospitals/${orgId}/limit`, {
        method: 'PATCH',
        body: JSON.stringify({ contributor_limit: val }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        setLimitEditing(s => ({
          ...s, [orgId]: { ...s[orgId], saving: false, error: b.detail || `Error ${res.status}` },
        }));
        return;
      }
      cancelLimitEdit(orgId);
      await loadHospitals();
    } catch (err) {
      setLimitEditing(s => ({ ...s, [orgId]: { ...s[orgId], saving: false, error: err.message } }));
    }
  };

  // ── Enable / disable hospital ─────────────────────────────────────────
  const requestToggle = (orgId) => {
    setConfirmDisable(s => ({ ...s, [orgId]: true }));
  };
  const cancelToggle = (orgId) => {
    setConfirmDisable(s => { const n = { ...s }; delete n[orgId]; return n; });
  };
  const confirmToggle = async (orgId, newActive) => {
    setConfirmDisable(s => { const n = { ...s }; delete n[orgId]; return n; });
    setStatusSaving(s => ({ ...s, [orgId]: true }));
    try {
      const res = await apiFetch(`/api/platform/hospitals/${orgId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ active: newActive }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        setListError(b.detail || `Could not update hospital status.`);
      } else {
        await loadHospitals();
      }
    } catch (err) {
      setListError(err.message);
    } finally {
      setStatusSaving(s => { const n = { ...s }; delete n[orgId]; return n; });
    }
  };

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <div style={{
      minHeight: '100vh',
      background: '#f5f2ff',
      fontFamily: 'system-ui, -apple-system, sans-serif',
    }}>

      {/* ── Top bar ──────────────────────────────────────────────────── */}
      <header style={{
        background: '#fff',
        borderBottom: '1px solid #e2e8f0',
        padding: '0 24px',
        height: 56,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        position: 'sticky', top: 0, zIndex: 50,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 800, fontSize: 18, color: '#1e1f3b' }}>Arogya</span>
          <span style={{ fontWeight: 800, fontSize: 18, color: '#5856D6' }}>360</span>
          <span style={{
            marginLeft: 8, fontSize: 11, fontWeight: 600, color: '#5856D6',
            background: '#ede9fe', padding: '2px 8px', borderRadius: 999,
          }}>Platform Admin</span>
        </div>
        <button
          onClick={logout}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            padding: '6px 12px', borderRadius: 8,
            border: '1px solid #e2e8f0', background: '#fff',
            fontSize: 13, color: '#475569', cursor: 'pointer',
          }}
        >
          <IcLogout /> Sign out
        </button>
      </header>

      {/* ── Page body ────────────────────────────────────────────────── */}
      <main style={{ maxWidth: 900, margin: '0 auto', padding: '32px 24px' }}>

        {/* ── Page title + create button ─────────────────────────────── */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <IcHospital />
            <h1 style={{ fontSize: 20, fontWeight: 700, color: '#1e1f3b', margin: 0 }}>Hospitals</h1>
            {!listLoading && (
              <span style={{ fontSize: 12, color: '#64748b' }}>{hospitals.length} registered</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              onClick={loadHospitals}
              disabled={listLoading}
              title="Refresh list"
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                padding: '7px 12px', borderRadius: 8,
                border: '1px solid #e2e8f0', background: '#fff',
                fontSize: 13, color: '#475569', cursor: 'pointer',
              }}
            >
              {listLoading ? <Spinner size={13} /> : <IcRefresh />} Refresh
            </button>
            <button
              onClick={() => { setShowCreate(v => !v); setCreateError(''); setCreateWarn(''); setCreateOk(''); }}
              style={{
                display: 'flex', alignItems: 'center', gap: 5,
                padding: '7px 14px', borderRadius: 8,
                border: 'none', background: '#5856D6',
                fontSize: 13, fontWeight: 600, color: '#fff', cursor: 'pointer',
              }}
            >
              <IcPlus /> New hospital
            </button>
          </div>
        </div>

        {/* ── Create form ───────────────────────────────────────────── */}
        {showCreate && (
          <form
            onSubmit={handleCreate}
            style={{
              background: '#fff', border: '1px solid #c7c4d6',
              borderRadius: 16, padding: 24, marginBottom: 24,
            }}
          >
            <h2 style={{ fontSize: 15, fontWeight: 700, color: '#1e1f3b', margin: '0 0 16px' }}>
              Add a new hospital
            </h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 12 }}>
              <div>
                <label style={labelStyle}>Hospital name *</label>
                <input
                  required
                  value={createName}
                  onChange={e => setCreateName(e.target.value)}
                  placeholder="e.g. City General Hospital"
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>Admin email *</label>
                <input
                  required
                  type="email"
                  value={createEmail}
                  onChange={e => setCreateEmail(e.target.value)}
                  placeholder="admin@hospital.org"
                  style={inputStyle}
                />
              </div>
            </div>
            <div style={{ marginBottom: 16, maxWidth: 180 }}>
              <label style={labelStyle}>Contributor limit</label>
              <input
                type="number"
                min={1} max={1000}
                value={createLimit}
                onChange={e => setCreateLimit(e.target.value)}
                style={inputStyle}
              />
              <p style={{ fontSize: 11, color: '#64748b', marginTop: 3 }}>
                Maximum active contributors (default 5)
              </p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <button
                type="submit"
                disabled={creating}
                style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  padding: '8px 18px', borderRadius: 8,
                  border: 'none', background: '#5856D6',
                  fontSize: 13, fontWeight: 600, color: '#fff',
                  cursor: creating ? 'not-allowed' : 'pointer', opacity: creating ? 0.7 : 1,
                }}
              >
                {creating ? <><Spinner size={13} /> Creating…</> : 'Create hospital'}
              </button>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                style={{
                  padding: '8px 14px', borderRadius: 8,
                  border: '1px solid #e2e8f0', background: '#fff',
                  fontSize: 13, color: '#475569', cursor: 'pointer',
                }}
              >
                Cancel
              </button>
            </div>
            <ErrorMsg msg={createError} />
            <WarnMsg  msg={createWarn} />
            <SuccessMsg msg={createOk} />
          </form>
        )}

        {/* Show create success/warn outside form too if form was closed */}
        {!showCreate && createOk  && <SuccessMsg msg={createOk}  />}
        {!showCreate && createWarn && <WarnMsg  msg={createWarn} />}

        {/* ── List error ───────────────────────────────────────────── */}
        <ErrorMsg msg={listError} />

        {/* ── Loading state ─────────────────────────────────────────── */}
        {listLoading && (
          <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
            <Spinner size={28} />
          </div>
        )}

        {/* ── Empty state ───────────────────────────────────────────── */}
        {!listLoading && hospitals.length === 0 && !listError && (
          <div style={{
            textAlign: 'center', padding: 48,
            background: '#fff', borderRadius: 16,
            border: '1px dashed #c7c4d6', color: '#64748b',
          }}>
            <IcHospital />
            <p style={{ marginTop: 12, fontSize: 14 }}>No hospitals yet.</p>
            <p style={{ fontSize: 12 }}>Click "New hospital" to add the first one.</p>
          </div>
        )}

        {/* ── Hospital cards ────────────────────────────────────────── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {hospitals.map(h => (
            <HospitalCard
              key={h.org_id}
              hospital={h}
              limitState={limitEditing[h.org_id]}
              resend={resendState[h.org_id]}
              confirmPending={confirmDisable[h.org_id]}
              statusBusy={statusSaving[h.org_id]}
              onResend={() => handleResend(h.org_id, h.admin_email)}
              onStartLimit={() => startLimitEdit(h.org_id, h.contributor_limit)}
              onCancelLimit={() => cancelLimitEdit(h.org_id)}
              onLimitChange={val => setLimitEditing(s => ({ ...s, [h.org_id]: { ...s[h.org_id], value: val } }))}
              onSaveLimit={() => saveLimitEdit(h.org_id)}
              onToggleStatus={() => requestToggle(h.org_id)}
              onConfirmToggle={() => confirmToggle(h.org_id, !h.active)}
              onCancelToggle={() => cancelToggle(h.org_id)}
            />
          ))}
        </div>

      </main>
    </div>
  );
}

// ── Hospital card ─────────────────────────────────────────────────────────────
function HospitalCard({
  hospital: h,
  limitState, resend,
  confirmPending, statusBusy,
  onResend, onStartLimit, onCancelLimit, onLimitChange, onSaveLimit,
  onToggleStatus, onConfirmToggle, onCancelToggle,
}) {
  const pct = h.contributor_limit > 0
    ? Math.min(100, Math.round((h.contributor_count / h.contributor_limit) * 100))
    : 0;

  return (
    <div style={{
      background: '#fff',
      border: '1px solid #e2e8f0',
      borderRadius: 14,
      padding: '16px 20px',
      opacity: h.active ? 1 : 0.75,
    }}>
      {/* ── Card header ───────────────────────────────────────────── */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
            <span style={{ fontSize: 15, fontWeight: 700, color: '#1e1f3b' }}>{h.name}</span>
            <Badge active={h.active} />
          </div>
          <span style={{ fontSize: 12, color: '#64748b' }}>{h.admin_email || '—'}</span>
        </div>

        {/* Action buttons ───────────────────────────────────────── */}
        <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
          {/* Resend setup email */}
          {h.admin_email && (
            <ActionBtn
              onClick={onResend}
              disabled={resend?.loading}
              title="Resend setup email"
            >
              {resend?.loading ? <Spinner size={12} /> : <IcMail />}
              <span>Resend setup email</span>
            </ActionBtn>
          )}

          {/* Enable / disable */}
          {!confirmPending ? (
            <ActionBtn
              onClick={onToggleStatus}
              disabled={statusBusy}
              title={h.active ? 'Disable hospital' : 'Enable hospital'}
              danger={h.active}
            >
              {statusBusy ? <Spinner size={12} /> : (h.active ? <IcX /> : <IcCheck />)}
              <span>{h.active ? 'Disable' : 'Enable'}</span>
            </ActionBtn>
          ) : (
            <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
              <span style={{ fontSize: 11, color: '#475569' }}>
                {h.active ? 'Disable hospital?' : 'Enable hospital?'}
              </span>
              <ActionBtn onClick={onConfirmToggle} danger={h.active} small>Confirm</ActionBtn>
              <ActionBtn onClick={onCancelToggle} small>Cancel</ActionBtn>
            </div>
          )}
        </div>
      </div>

      {/* ── Contributor usage bar ─────────────────────────────────── */}
      <div style={{ marginBottom: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
          <span style={{ fontSize: 11, color: '#64748b', fontWeight: 600 }}>Contributors</span>
          {/* Limit edit inline */}
          {!limitState ? (
            <span style={{ fontSize: 11, color: '#64748b' }}>
              {h.contributor_count} / {h.contributor_limit}
              <button
                onClick={onStartLimit}
                title="Edit limit"
                style={{ marginLeft: 6, background: 'none', border: 'none', cursor: 'pointer', color: '#5856D6', padding: 0 }}
              >
                <IcEdit />
              </button>
            </span>
          ) : (
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ fontSize: 11, color: '#64748b' }}>{h.contributor_count} /</span>
              <input
                type="number" min={1} max={1000}
                value={limitState.value}
                onChange={e => onLimitChange(e.target.value)}
                style={{ width: 54, padding: '1px 4px', fontSize: 11, border: '1px solid #c7c4d6', borderRadius: 6 }}
              />
              <button onClick={onSaveLimit} disabled={limitState.saving} title="Save"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#16a34a' }}>
                {limitState.saving ? <Spinner size={11} /> : <IcCheck />}
              </button>
              <button onClick={onCancelLimit} title="Cancel"
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#dc2626' }}>
                <IcX />
              </button>
              {limitState.error && (
                <span style={{ fontSize: 10, color: '#dc2626' }}>{limitState.error}</span>
              )}
            </span>
          )}
        </div>
        {/* Progress bar */}
        <div style={{ height: 6, background: '#e2e8f0', borderRadius: 3, overflow: 'hidden' }}>
          <div style={{
            height: '100%', borderRadius: 3,
            width: `${pct}%`,
            background: pct >= 100 ? '#dc2626' : pct >= 80 ? '#f59e0b' : '#5856D6',
            transition: 'width 0.3s',
          }} />
        </div>
      </div>

      {/* ── Resend feedback ───────────────────────────────────────── */}
      {resend?.ok    && <SuccessMsg msg={resend.ok} />}
      {resend?.error && <ErrorMsg  msg={resend.error} />}
    </div>
  );
}

// ── Tiny action button ────────────────────────────────────────────────────────
function ActionBtn({ children, onClick, disabled, danger, small, title }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 4,
        padding: small ? '3px 8px' : '5px 10px',
        fontSize: small ? 11 : 12, fontWeight: 500,
        borderRadius: 6, cursor: disabled ? 'not-allowed' : 'pointer',
        opacity: disabled ? 0.6 : 1,
        border: `1px solid ${danger ? '#fca5a5' : '#e2e8f0'}`,
        background: danger ? '#fff1f2' : '#f8fafc',
        color: danger ? '#dc2626' : '#475569',
        transition: 'opacity 0.15s',
      }}
    >
      {children}
    </button>
  );
}

// ── Style constants ───────────────────────────────────────────────────────────
const labelStyle = {
  display: 'block', fontSize: 11, fontWeight: 600,
  color: '#475569', marginBottom: 4,
};
const inputStyle = {
  width: '100%', padding: '7px 10px',
  fontSize: 13, border: '1px solid #c7c4d6',
  borderRadius: 8, outline: 'none', boxSizing: 'border-box',
  background: '#fff', color: '#1e1f3b',
};
