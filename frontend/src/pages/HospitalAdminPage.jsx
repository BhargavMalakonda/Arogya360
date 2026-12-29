/**
 * HospitalAdminPage.jsx  —  /hospital-admin
 * ------------------------------------------
 * Hospital admin dashboard — "Contributors and Reports".
 *
 * Features:
 *   - Tab: Contributors
 *       Add a contributor (sends password-setup email via sendPasswordResetEmail)
 *       Show used/limit
 *       Enable / disable contributors
 *       List all contributors with status badges
 *   - Tab: Reports
 *       List organisation reports (GET /api/reports/org)
 *       Filters: category, status
 *       Flag a report with a reason (POST /api/corrections/flag)
 *       Show flagged and corrected counts in summary bar
 *
 * No new libraries. No firestore.rules changes.
 */

import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { auth } from '../lib/firebase';
import { sendPasswordResetEmail } from 'firebase/auth';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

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

// ── Tiny helpers ──────────────────────────────────────────────────────────────
const Spinner = ({ size = 16 }) => (
  <svg className="animate-spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
  </svg>
);

const ErrMsg = ({ msg }) => msg ? (
  <p role="alert" style={{ fontSize: 12, color: '#b91c1c', marginTop: 4, padding: '5px 10px', background: '#fef2f2', borderRadius: 7, border: '1px solid #fca5a5' }}>{msg}</p>
) : null;
const OkMsg = ({ msg }) => msg ? (
  <p role="status" style={{ fontSize: 12, color: '#065f46', marginTop: 4, padding: '5px 10px', background: '#d1fae5', borderRadius: 7, border: '1px solid #6ee7b7' }}>{msg}</p>
) : null;
const WarnMsg = ({ msg }) => msg ? (
  <p style={{ fontSize: 12, color: '#92400e', marginTop: 4, padding: '5px 10px', background: '#fffbeb', borderRadius: 7, border: '1px solid #fcd34d' }}>{msg}</p>
) : null;

const lbl = { display: 'block', fontSize: 11, fontWeight: 600, color: '#475569', marginBottom: 3 };
const inp = { width: '100%', padding: '7px 10px', fontSize: 13, border: '1px solid #c7c4d6', borderRadius: 8, outline: 'none', boxSizing: 'border-box', background: '#fff' };
const btn = (extra = {}) => ({
  display: 'inline-flex', alignItems: 'center', gap: 5,
  padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600,
  border: 'none', cursor: 'pointer', ...extra,
});

function formatDate(iso) {
  if (!iso) return '—';
  try { return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }); }
  catch { return iso; }
}

const STATUS_CFG = {
  active:    { bg: '#dcfce7', color: '#15803d' },
  flagged:   { bg: '#fef9c3', color: '#92400e' },
  corrected: { bg: '#dbeafe', color: '#1d4ed8' },
  confirmed: { bg: '#ede9fe', color: '#6d28d9' },
};
const StatusBadge = ({ status }) => {
  const cfg = STATUS_CFG[status] || { bg: '#f1f5f9', color: '#475569' };
  return (
    <span style={{ display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600, textTransform: 'capitalize', background: cfg.bg, color: cfg.color }}>{status}</span>
  );
};

const CATEGORIES = ['respiratory', 'cardiovascular', 'metabolic', 'general'];

// ── Main component ────────────────────────────────────────────────────────────
export default function HospitalAdminPage() {
  const { logout, userProfile } = useAuth();
  const [tab, setTab] = useState('contributors');  // 'contributors' | 'reports'

  return (
    <div style={{ minHeight: '100vh', background: '#f5f2ff', fontFamily: 'system-ui, -apple-system, sans-serif' }}>
      {/* Top bar */}
      <header style={{ background: '#fff', borderBottom: '1px solid #e2e8f0', padding: '0 24px', height: 56, display: 'flex', alignItems: 'center', justifyContent: 'space-between', position: 'sticky', top: 0, zIndex: 50 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ fontWeight: 800, fontSize: 18, color: '#1e1f3b' }}>Arogya</span>
          <span style={{ fontWeight: 800, fontSize: 18, color: '#5856D6' }}>360</span>
          <span style={{ marginLeft: 8, fontSize: 11, fontWeight: 600, color: '#0369a1', background: '#e0f2fe', padding: '2px 8px', borderRadius: 999 }}>Hospital Admin</span>
          {userProfile?.name && <span style={{ fontSize: 12, color: '#64748b', marginLeft: 6 }}>{userProfile.name}</span>}
        </div>
        <button onClick={logout} style={{ padding: '6px 14px', borderRadius: 8, border: '1px solid #e2e8f0', background: '#fff', fontSize: 13, color: '#475569', cursor: 'pointer' }}>Sign out</button>
      </header>

      {/* Tab bar */}
      <div style={{ background: '#fff', borderBottom: '1px solid #e2e8f0', padding: '0 24px', display: 'flex', gap: 0 }}>
        {[['contributors', 'Contributors'], ['reports', 'Reports']].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)} style={{ padding: '12px 20px', fontSize: 13, fontWeight: 600, background: 'none', border: 'none', borderBottom: tab === key ? '2px solid #5856D6' : '2px solid transparent', color: tab === key ? '#5856D6' : '#64748b', cursor: 'pointer' }}>{label}</button>
        ))}
      </div>

      <main style={{ maxWidth: 900, margin: '0 auto', padding: '28px 20px' }}>
        {tab === 'contributors' ? <ContributorsTab /> : <ReportsTab />}
      </main>
    </div>
  );
}

// ── Contributors tab ──────────────────────────────────────────────────────────
function ContributorsTab() {
  const [contributors, setContributors]   = useState([]);
  const [loading, setLoading]             = useState(true);
  const [listError, setListError]         = useState('');
  const [orgInfo, setOrgInfo]             = useState(null);  // { contributor_count, contributor_limit }

  // Add form
  const [showAdd, setShowAdd]             = useState(false);
  const [addEmail, setAddEmail]           = useState('');
  const [addName, setAddName]             = useState('');
  const [adding, setAdding]               = useState(false);
  const [addError, setAddError]           = useState('');
  const [addOk, setAddOk]                 = useState('');
  const [addWarn, setAddWarn]             = useState('');

  // Per-row state: { [uid]: { saving, error } }
  const [rowState, setRowState]           = useState({});

  const load = useCallback(async () => {
    setLoading(true);
    setListError('');
    try {
      const res = await apiFetch('/api/org/contributors');
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      const data = await res.json();
      setContributors(data.contributors || []);
      // Build org info from list
      const active = (data.contributors || []).filter(c => !c.disabled).length;
      setOrgInfo({ contributor_count: active, contributor_limit: null });
    } catch (err) {
      setListError('Could not load contributors: ' + err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  // Also load platform info for the limit (GET /api/org/contributors returns count via org_id)
  useEffect(() => { load(); }, [load]);

  const handleAdd = async (e) => {
    e.preventDefault();
    setAddError(''); setAddOk(''); setAddWarn('');
    setAdding(true);
    try {
      const res = await apiFetch('/api/org/contributors', {
        method: 'POST',
        body:   JSON.stringify({ email: addEmail.trim(), display_name: addName.trim() }),
      });
      const body = await res.json();
      if (res.status === 409) {
        setAddError(body.detail?.includes('limit')
          ? `Contributor limit reached. Contact your platform admin.`
          : `That email is already registered.`);
        return;
      }
      if (!res.ok) { setAddError(body.detail || `Error ${res.status}`); return; }

      // Send password-setup email
      let emailSent = false;
      try { await sendPasswordResetEmail(auth, addEmail.trim()); emailSent = true; }
      catch (emailErr) { console.warn('[HospitalAdmin] setup email failed:', emailErr.message); }

      setAddOk(`Contributor added.${emailSent ? ' Setup email sent.' : ''}`);
      if (!emailSent) setAddWarn('Setup email could not be sent — use "Resend" on the row.');
      setAddEmail(''); setAddName('');
      setShowAdd(false);
      await load();
    } finally {
      setAdding(false);
    }
  };

  const toggleStatus = async (uid, currentDisabled) => {
    setRowState(s => ({ ...s, [uid]: { saving: true, error: '' } }));
    try {
      const res = await apiFetch(`/api/org/contributors/${uid}/status`, {
        method: 'PATCH',
        body:   JSON.stringify({ disabled: !currentDisabled }),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        setRowState(s => ({ ...s, [uid]: { saving: false, error: b.detail || 'Error' } }));
        return;
      }
      setRowState(s => ({ ...s, [uid]: { saving: false, error: '' } }));
      await load();
    } catch (err) {
      setRowState(s => ({ ...s, [uid]: { saving: false, error: err.message } }));
    }
  };

  const resendSetup = async (uid, email) => {
    setRowState(s => ({ ...s, [uid]: { saving: true, error: '' } }));
    try {
      await sendPasswordResetEmail(auth, email);
      setRowState(s => ({ ...s, [uid]: { saving: false, error: '', ok: 'Email sent.' } }));
    } catch (err) {
      setRowState(s => ({ ...s, [uid]: { saving: false, error: `Could not send: ${err.message}`, ok: '' } }));
    }
  };

  const active = contributors.filter(c => !c.disabled).length;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <h2 style={{ fontSize: 17, fontWeight: 700, color: '#1e1f3b', margin: 0 }}>Contributors</h2>
          {!loading && (
            <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>
              {active} active of {contributors.length} total
            </p>
          )}
        </div>
        <button onClick={() => { setShowAdd(v => !v); setAddError(''); setAddOk(''); setAddWarn(''); }}
          style={btn({ background: '#5856D6', color: '#fff', padding: '7px 16px' })}>
          + Add contributor
        </button>
      </div>

      {showAdd && (
        <form onSubmit={handleAdd} style={{ background: '#fff', border: '1px solid #c7c4d6', borderRadius: 12, padding: 18, marginBottom: 18 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
            <div><label style={lbl}>Email *</label><input required type="email" value={addEmail} onChange={e => setAddEmail(e.target.value)} placeholder="contributor@hospital.org" style={inp} /></div>
            <div><label style={lbl}>Display name</label><input value={addName} onChange={e => setAddName(e.target.value)} placeholder="Optional" style={inp} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={adding} style={btn({ background: '#5856D6', color: '#fff', opacity: adding ? 0.7 : 1 })}>
              {adding ? <><Spinner size={12}/> Adding…</> : 'Add contributor'}
            </button>
            <button type="button" onClick={() => setShowAdd(false)} style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>Cancel</button>
          </div>
          <ErrMsg msg={addError} />
          <OkMsg  msg={addOk} />
          <WarnMsg msg={addWarn} />
        </form>
      )}

      <ErrMsg msg={listError} />

      {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size={28}/></div>}

      {!loading && contributors.length === 0 && !listError && (
        <div style={{ textAlign: 'center', padding: 40, background: '#fff', borderRadius: 12, border: '1px dashed #c7c4d6', color: '#64748b' }}>
          <p style={{ fontSize: 14 }}>No contributors yet. Click "Add contributor" to invite the first one.</p>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {contributors.map(c => {
          const rs = rowState[c.uid] || {};
          return (
            <div key={c.uid} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, opacity: c.disabled ? 0.7 : 1 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#1e1f3b' }}>{c.name || c.email}</span>
                  <StatusBadge status={c.disabled ? 'disabled' : 'active'} />
                </div>
                <span style={{ fontSize: 11, color: '#64748b' }}>{c.email}</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                <button onClick={() => resendSetup(c.uid, c.email)} disabled={rs.saving}
                  title="Resend setup email"
                  style={btn({ background: '#f8fafc', border: '1px solid #e2e8f0', color: '#475569', fontSize: 11 })}>
                  {rs.saving ? <Spinner size={11}/> : '✉'} Resend
                </button>
                <button onClick={() => toggleStatus(c.uid, c.disabled)} disabled={rs.saving}
                  style={btn({
                    background: c.disabled ? '#f0fdf4' : '#fff1f2',
                    border: `1px solid ${c.disabled ? '#86efac' : '#fca5a5'}`,
                    color: c.disabled ? '#15803d' : '#dc2626', fontSize: 11,
                  })}>
                  {rs.saving ? <Spinner size={11}/> : (c.disabled ? 'Enable' : 'Disable')}
                </button>
              </div>
              {rs.error && <ErrMsg msg={rs.error} />}
              {rs.ok    && <OkMsg  msg={rs.ok}   />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Reports tab ───────────────────────────────────────────────────────────────
function ReportsTab() {
  const [reports, setReports]           = useState([]);
  const [loading, setLoading]           = useState(true);
  const [listError, setListError]       = useState('');
  const [catFilter, setCatFilter]       = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Flag dialog state
  const [flagging, setFlagging]         = useState(null);  // report id or null
  const [flagReason, setFlagReason]     = useState('');
  const [flagMessage, setFlagMessage]   = useState('');
  const [flagSaving, setFlagSaving]     = useState(false);
  const [flagError, setFlagError]       = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setListError('');
    try {
      const params = new URLSearchParams();
      if (catFilter)    params.set('category', catFilter);
      if (statusFilter) params.set('status',   statusFilter);
      const res = await apiFetch(`/api/reports/org?${params}`);
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      const data = await res.json();
      setReports(data.reports || []);
    } catch (err) {
      setListError('Could not load reports: ' + err.message);
    } finally {
      setLoading(false);
    }
  }, [catFilter, statusFilter]);

  useEffect(() => { load(); }, [load]);

  // Summary counts
  const counts = reports.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] || 0) + 1;
    return acc;
  }, {});

  const submitFlag = async () => {
    if (!flagReason.trim() || !flagMessage.trim()) {
      setFlagError('Reason and message are required.');
      return;
    }
    setFlagSaving(true);
    setFlagError('');
    try {
      const res = await apiFetch('/api/corrections/flag', {
        method: 'POST',
        body:   JSON.stringify({ report_id: flagging, reason: flagReason.trim(), message: flagMessage.trim() }),
      });
      const body = await res.json();
      if (res.status === 409) { setFlagError(body.detail || 'Report cannot be flagged in its current state.'); return; }
      if (res.status === 404) { setFlagError('Report not found — it may belong to another organisation.'); return; }
      if (!res.ok)             { setFlagError(body.detail || `Error ${res.status}`); return; }
      setFlagging(null); setFlagReason(''); setFlagMessage('');
      await load();
    } catch (err) {
      setFlagError('Could not submit flag: ' + err.message);
    } finally {
      setFlagSaving(false);
    }
  };

  return (
    <div>
      {/* Summary bar */}
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        {[['active', '#dcfce7', '#15803d'], ['flagged', '#fef9c3', '#92400e'], ['corrected', '#dbeafe', '#1d4ed8'], ['confirmed', '#ede9fe', '#6d28d9']].map(([s, bg, color]) => (
          <div key={s} style={{ padding: '6px 14px', borderRadius: 10, background: bg, color, fontSize: 12, fontWeight: 600 }}>
            {counts[s] || 0} {s}
          </div>
        ))}
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <select value={catFilter} onChange={e => setCatFilter(e.target.value)} style={{ ...inp, width: 180 }}>
          <option value="">All categories</option>
          {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ ...inp, width: 160 }}>
          <option value="">All statuses</option>
          {['active', 'flagged', 'corrected', 'confirmed'].map(s => <option key={s} value={s}>{s}</option>)}
        </select>
        <button onClick={load} style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>
          {loading ? <Spinner size={12}/> : '↻'} Refresh
        </button>
      </div>

      <ErrMsg msg={listError} />

      {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size={28}/></div>}

      {!loading && reports.length === 0 && !listError && (
        <div style={{ textAlign: 'center', padding: 40, background: '#fff', borderRadius: 12, border: '1px dashed #c7c4d6', color: '#64748b' }}>
          <p style={{ fontSize: 14 }}>No reports match the current filters.</p>
        </div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {reports.map(r => (
          <div key={r.id} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                  <StatusBadge status={r.status} />
                  <span style={{ fontSize: 13, fontWeight: 600, color: '#1e1f3b' }}>
                    {r.pincode} · {r.category}
                  </span>
                </div>
                <div style={{ fontSize: 12, color: '#64748b', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>Cases: {r.case_count}</span>
                  <span>Referral: {r.urgent_referral?.replace('_', ' ') || '—'}</span>
                  <span>Date: {formatDate(r.reported_date)}</span>
                  <span>Mode: {r.mode}</span>
                </div>
              </div>
              {r.status === 'active' && (
                <button
                  onClick={() => { setFlagging(r.id); setFlagReason(''); setFlagMessage(''); setFlagError(''); }}
                  style={btn({ background: '#fff1f2', border: '1px solid #fca5a5', color: '#dc2626', fontSize: 11 })}>
                  🚩 Flag
                </button>
              )}
            </div>

            {/* Inline flag form */}
            {flagging === r.id && (
              <div style={{ marginTop: 12, padding: '12px 14px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8 }}>
                <p style={{ fontSize: 12, fontWeight: 600, color: '#991b1b', margin: '0 0 8px' }}>Flag this report for contributor review</p>
                <div style={{ marginBottom: 8 }}>
                  <label style={lbl}>Reason code *</label>
                  <input value={flagReason} onChange={e => setFlagReason(e.target.value)} placeholder="e.g. data_quality" style={inp} />
                </div>
                <div style={{ marginBottom: 10 }}>
                  <label style={lbl}>Message to contributor *</label>
                  <textarea value={flagMessage} onChange={e => setFlagMessage(e.target.value)} placeholder="Please verify the case count…" rows={2}
                    style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} />
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={submitFlag} disabled={flagSaving}
                    style={btn({ background: '#dc2626', color: '#fff', opacity: flagSaving ? 0.7 : 1 })}>
                    {flagSaving ? <><Spinner size={12}/> Flagging…</> : 'Submit flag'}
                  </button>
                  <button onClick={() => setFlagging(null)} style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>Cancel</button>
                </div>
                <ErrMsg msg={flagError} />
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
