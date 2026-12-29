/**
 * HospitalAdminPage.jsx  —  /hospital-admin
 * ------------------------------------------
 * Hospital admin dashboard — three tabs:
 *   Contributors  — add, enable/disable contributors
 *   Reports       — list, filter, flag reports
 *   Community Hotspots — map + per-pincode aggregated data via GET /api/hotspots
 *
 * Map: Leaflet 1.9.4 + @maplibre/maplibre-gl-leaflet backed by OpenFreeMap
 * Positron style.  No CARTO key required.  Heat layer preserved from the old
 * health-official heatmap (self-contained canvas L.Layer, no leaflet-heat).
 *
 * No new libraries beyond maplibre-gl + @maplibre/maplibre-gl-leaflet.
 * No firestore.rules changes.
 */

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useAuth } from '../context/AuthContext';
import { auth } from '../lib/firebase';
import { sendPasswordResetEmail } from 'firebase/auth';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '@maplibre/maplibre-gl-leaflet';
import 'maplibre-gl/dist/maplibre-gl.css';
import PINCODE_COORDS from '../data/pincodeCoordinates.json';

const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

// OpenFreeMap Positron — no API key needed
const OFM_STYLE        = 'https://tiles.openfreemap.org/styles/positron';
const OFM_ATTRIBUTION  =
  '© <a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> ' +
  '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap contributors</a>';

const DEFAULT_CENTER   = [12.9716, 80.2209];
const DEFAULT_ZOOM     = 10;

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

// ── Shared tiny helpers ───────────────────────────────────────────────────────
const Spinner = ({ size = 16 }) => (
  <svg className="animate-spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
  </svg>
);
const ErrMsg  = ({ msg }) => msg ? <p role="alert" style={{ fontSize: 12, color: '#b91c1c', marginTop: 4, padding: '5px 10px', background: '#fef2f2', borderRadius: 7, border: '1px solid #fca5a5' }}>{msg}</p> : null;
const OkMsg   = ({ msg }) => msg ? <p role="status" style={{ fontSize: 12, color: '#065f46', marginTop: 4, padding: '5px 10px', background: '#d1fae5', borderRadius: 7, border: '1px solid #6ee7b7' }}>{msg}</p> : null;
const WarnMsg = ({ msg }) => msg ? <p style={{ fontSize: 12, color: '#92400e', marginTop: 4, padding: '5px 10px', background: '#fffbeb', borderRadius: 7, border: '1px solid #fcd34d' }}>{msg}</p> : null;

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

// ── Status colour for hotspot markers ────────────────────────────────────────
const HOTSPOT_STATUS_COLOR = {
  'Needs review':        '#ef4444',
  'Not enough history':  '#f59e0b',
  'Below threshold':     '#22c55e',
};

// ══════════════════════════════════════════════════════════════════════════════
// Main component
// ══════════════════════════════════════════════════════════════════════════════

export default function HospitalAdminPage() {
  const { logout, userProfile } = useAuth();
  const [tab, setTab] = useState('overview');  // 'overview'|'contributors'|'reports'|'hotspots'|'outreach'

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
        {[
          ['overview',      'Overview'],
          ['contributors',  'Contributors'],
          ['reports',       'Reports'],
          ['hotspots',      'Community Hotspots'],
          ['outreach',      'Outreach Planning'],
        ].map(([key, label]) => {
          const disabled = key === 'outreach';
          return (
            <button key={key} onClick={() => !disabled && setTab(key)}
              title={disabled ? 'Coming soon' : undefined}
              style={{
                padding: '12px 20px', fontSize: 13, fontWeight: 600,
                background: 'none', border: 'none',
                borderBottom: tab === key ? '2px solid #5856D6' : '2px solid transparent',
                color: disabled ? '#c7c4d6' : tab === key ? '#5856D6' : '#64748b',
                cursor: disabled ? 'not-allowed' : 'pointer',
              }}>
              {label}{disabled && <span style={{ marginLeft: 5, fontSize: 10, color: '#c7c4d6', fontWeight: 400 }}>Coming soon</span>}
            </button>
          );
        })}
      </div>

      <main style={{ maxWidth: tab === 'hotspots' ? 1100 : 900, margin: '0 auto', padding: '28px 20px' }}>
        {tab === 'overview'      && <OverviewTab />}
        {tab === 'contributors'  && <ContributorsTab />}
        {tab === 'reports'       && <ReportsTab />}
        {tab === 'hotspots'      && <HotspotsTab />}
      </main>
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// Overview tab
// ══════════════════════════════════════════════════════════════════════════════

function OverviewTab() {
  const [data, setData]       = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError]     = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const [rRes, cRes, hRes] = await Promise.all([
        apiFetch('/api/reports/org'),
        apiFetch('/api/org/contributors'),
        apiFetch('/api/hotspots?period=7d'),
      ]);
      if (!rRes.ok || !cRes.ok || !hRes.ok)
        throw new Error(`Server error (reports:${rRes.status} contribs:${cRes.status} hotspots:${hRes.status})`);
      const [rd, cd, hd] = await Promise.all([rRes.json(), cRes.json(), hRes.json()]);
      const reports     = rd.reports || [];
      const contributors = cd.contributors || [];
      const hotspots    = hd.hotspots    || [];
      setData({
        total_reports:    reports.length,
        total_cases:      reports.reduce((s, r) => s + (r.case_count || 0), 0),
        active_contribs:  contributors.filter(c => !c.disabled).length,
        flagged_reports:  reports.filter(r => r.status === 'flagged').length,
        needs_review:     hotspots.filter(h => h.status === 'Needs review').length,
        period_start:     hd.meta?.current_start || '',
        period_end_excl:  hd.meta?.current_end   || '',
      });
    } catch (err) {
      setError('Could not load overview: ' + err.message);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const periodEnd = data
    ? (() => { const d = new Date(data.period_end_excl); d.setDate(d.getDate() - 1); return d.toISOString().slice(0, 10); })()
    : '';

  const statStyle = { background: '#fff', border: '1px solid #e2e8f0', borderRadius: 14, padding: '18px 22px', flex: '1 1 160px' };
  const numStyle  = { fontSize: 32, fontWeight: 800, color: '#1e1f3b', margin: '4px 0 0' };

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 20 }}>
        <h2 style={{ fontSize: 18, fontWeight: 700, color: '#1e1f3b', margin: 0 }}>Overview</h2>
        <button onClick={load} disabled={loading}
          style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>
          {loading ? <Spinner size={12}/> : '↻'} Refresh
        </button>
      </div>

      {data && (
        <p style={{ fontSize: 11, color: '#64748b', marginBottom: 16 }}>
          Reports period: {data.period_start} → {periodEnd} (IST, last 7 days)
        </p>
      )}

      <ErrMsg msg={error} />
      {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}><Spinner size={28}/></div>}

      {data && !loading && (
        <>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 24 }}>
            <div style={statStyle}>
              <p style={{ fontSize: 11, fontWeight: 600, color: '#64748b', margin: 0 }}>REPORTS THIS PERIOD</p>
              <p style={numStyle}>{data.total_reports}</p>
            </div>
            <div style={statStyle}>
              <p style={{ fontSize: 11, fontWeight: 600, color: '#64748b', margin: 0 }}>CASES THIS PERIOD</p>
              <p style={numStyle}>{data.total_cases}</p>
            </div>
            <div style={statStyle}>
              <p style={{ fontSize: 11, fontWeight: 600, color: '#64748b', margin: 0 }}>ACTIVE CONTRIBUTORS</p>
              <p style={numStyle}>{data.active_contribs}</p>
            </div>
            <div style={{ ...statStyle, border: '1px solid #fca5a5', background: '#fff5f5' }}>
              <p style={{ fontSize: 11, fontWeight: 600, color: '#dc2626', margin: 0 }}>FLAGGED REPORTS</p>
              <p style={{ ...numStyle, color: '#dc2626' }}>{data.flagged_reports}</p>
            </div>
            <div style={{ ...statStyle, border: `1px solid ${data.needs_review > 0 ? '#fca5a5' : '#e2e8f0'}`, background: data.needs_review > 0 ? '#fff5f5' : '#fff' }}>
              <p style={{ fontSize: 11, fontWeight: 600, color: data.needs_review > 0 ? '#dc2626' : '#64748b', margin: 0 }}>PINCODES NEEDING REVIEW</p>
              <p style={{ ...numStyle, color: data.needs_review > 0 ? '#dc2626' : '#1e1f3b' }}>{data.needs_review}</p>
            </div>
          </div>
          <div style={{ padding: '12px 16px', background: '#fffbeb', border: '1px solid #fcd34d', borderRadius: 10, fontSize: 12, color: '#78350f' }}>
            ⚠ <strong>Prototype thresholds — not clinically validated.</strong>{' '}
            "Pincodes needing review" shows <em>potential emerging trends</em> only.
            Open the Community Hotspots tab for the full breakdown.
          </div>
        </>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// Contributors tab (unchanged)
// ══════════════════════════════════════════════════════════════════════════════

function ContributorsTab() {
  const [contributors, setContributors] = useState([]);
  const [loading, setLoading]           = useState(true);
  const [listError, setListError]       = useState('');
  const [showAdd, setShowAdd]           = useState(false);
  const [addEmail, setAddEmail]         = useState('');
  const [addName, setAddName]           = useState('');
  const [adding, setAdding]             = useState(false);
  const [addError, setAddError]         = useState('');
  const [addOk, setAddOk]               = useState('');
  const [addWarn, setAddWarn]           = useState('');
  const [rowState, setRowState]         = useState({});

  const load = useCallback(async () => {
    setLoading(true); setListError('');
    try {
      const res = await apiFetch('/api/org/contributors');
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      setContributors((await res.json()).contributors || []);
    } catch (err) { setListError('Could not load contributors: ' + err.message); }
    finally       { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAdd = async (e) => {
    e.preventDefault();
    setAddError(''); setAddOk(''); setAddWarn(''); setAdding(true);
    try {
      const res  = await apiFetch('/api/org/contributors', { method: 'POST', body: JSON.stringify({ email: addEmail.trim(), display_name: addName.trim() }) });
      const body = await res.json();
      if (res.status === 409) { setAddError(body.detail?.includes('limit') ? 'Contributor limit reached. Contact your platform admin.' : 'That email is already registered.'); return; }
      if (!res.ok)             { setAddError(body.detail || `Error ${res.status}`); return; }
      let emailSent = false;
      try { await sendPasswordResetEmail(auth, addEmail.trim()); emailSent = true; } catch {}
      setAddOk(`Contributor added.${emailSent ? ' Setup email sent.' : ''}`);
      if (!emailSent) setAddWarn('Setup email could not be sent — use "Resend" on the row.');
      setAddEmail(''); setAddName(''); setShowAdd(false);
      await load();
    } finally { setAdding(false); }
  };

  const toggleStatus = async (uid, cur) => {
    setRowState(s => ({ ...s, [uid]: { saving: true, error: '' } }));
    try {
      const res = await apiFetch(`/api/org/contributors/${uid}/status`, { method: 'PATCH', body: JSON.stringify({ disabled: !cur }) });
      if (!res.ok) { const b = await res.json().catch(() => ({})); setRowState(s => ({ ...s, [uid]: { saving: false, error: b.detail || 'Error' } })); return; }
      setRowState(s => ({ ...s, [uid]: { saving: false, error: '' } }));
      await load();
    } catch (err) { setRowState(s => ({ ...s, [uid]: { saving: false, error: err.message } })); }
  };

  const resendSetup = async (uid, email) => {
    setRowState(s => ({ ...s, [uid]: { saving: true, error: '' } }));
    try { await sendPasswordResetEmail(auth, email); setRowState(s => ({ ...s, [uid]: { saving: false, error: '', ok: 'Email sent.' } })); }
    catch (err) { setRowState(s => ({ ...s, [uid]: { saving: false, error: `Could not send: ${err.message}`, ok: '' } })); }
  };

  const active = contributors.filter(c => !c.disabled).length;

  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <h2 style={{ fontSize: 17, fontWeight: 700, color: '#1e1f3b', margin: 0 }}>Contributors</h2>
          {!loading && <p style={{ fontSize: 12, color: '#64748b', margin: '2px 0 0' }}>{active} active of {contributors.length} total</p>}
        </div>
        <button onClick={() => { setShowAdd(v => !v); setAddError(''); setAddOk(''); setAddWarn(''); }} style={btn({ background: '#5856D6', color: '#fff', padding: '7px 16px' })}>+ Add contributor</button>
      </div>

      {showAdd && (
        <form onSubmit={handleAdd} style={{ background: '#fff', border: '1px solid #c7c4d6', borderRadius: 12, padding: 18, marginBottom: 18 }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 12 }}>
            <div><label style={lbl}>Email *</label><input required type="email" value={addEmail} onChange={e => setAddEmail(e.target.value)} placeholder="contributor@hospital.org" style={inp} /></div>
            <div><label style={lbl}>Display name</label><input value={addName} onChange={e => setAddName(e.target.value)} placeholder="Optional" style={inp} /></div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="submit" disabled={adding} style={btn({ background: '#5856D6', color: '#fff', opacity: adding ? 0.7 : 1 })}>{adding ? <><Spinner size={12}/> Adding…</> : 'Add contributor'}</button>
            <button type="button" onClick={() => setShowAdd(false)} style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>Cancel</button>
          </div>
          <ErrMsg msg={addError} /><OkMsg msg={addOk} /><WarnMsg msg={addWarn} />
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
                <button onClick={() => resendSetup(c.uid, c.email)} disabled={rs.saving} title="Resend setup email" style={btn({ background: '#f8fafc', border: '1px solid #e2e8f0', color: '#475569', fontSize: 11 })}>{rs.saving ? <Spinner size={11}/> : '✉'} Resend</button>
                <button onClick={() => toggleStatus(c.uid, c.disabled)} disabled={rs.saving} style={btn({ background: c.disabled ? '#f0fdf4' : '#fff1f2', border: `1px solid ${c.disabled ? '#86efac' : '#fca5a5'}`, color: c.disabled ? '#15803d' : '#dc2626', fontSize: 11 })}>{rs.saving ? <Spinner size={11}/> : (c.disabled ? 'Enable' : 'Disable')}</button>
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

// ══════════════════════════════════════════════════════════════════════════════
// Reports tab (unchanged)
// ══════════════════════════════════════════════════════════════════════════════

function ReportsTab() {
  const [reports, setReports]         = useState([]);
  const [loading, setLoading]         = useState(true);
  const [listError, setListError]     = useState('');
  const [catFilter, setCatFilter]     = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [flagging, setFlagging]       = useState(null);
  const [flagReason, setFlagReason]   = useState('');
  const [flagMessage, setFlagMessage] = useState('');
  const [flagSaving, setFlagSaving]   = useState(false);
  const [flagError, setFlagError]     = useState('');

  const load = useCallback(async () => {
    setLoading(true); setListError('');
    try {
      const params = new URLSearchParams();
      if (catFilter)    params.set('category', catFilter);
      if (statusFilter) params.set('status',   statusFilter);
      const res = await apiFetch(`/api/reports/org?${params}`);
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      setReports((await res.json()).reports || []);
    } catch (err) { setListError('Could not load reports: ' + err.message); }
    finally       { setLoading(false); }
  }, [catFilter, statusFilter]);

  useEffect(() => { load(); }, [load]);

  const counts = reports.reduce((acc, r) => { acc[r.status] = (acc[r.status] || 0) + 1; return acc; }, {});

  const submitFlag = async () => {
    if (!flagReason.trim() || !flagMessage.trim()) { setFlagError('Reason and message are required.'); return; }
    setFlagSaving(true); setFlagError('');
    try {
      const res  = await apiFetch('/api/corrections/flag', { method: 'POST', body: JSON.stringify({ report_id: flagging, reason: flagReason.trim(), message: flagMessage.trim() }) });
      const body = await res.json();
      if (res.status === 409) { setFlagError(body.detail || 'Report cannot be flagged in its current state.'); return; }
      if (res.status === 404) { setFlagError('Report not found.'); return; }
      if (!res.ok)             { setFlagError(body.detail || `Error ${res.status}`); return; }
      setFlagging(null); setFlagReason(''); setFlagMessage('');
      await load();
    } catch (err) { setFlagError('Could not submit flag: ' + err.message); }
    finally       { setFlagSaving(false); }
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 16 }}>
        {[['active','#dcfce7','#15803d'],['flagged','#fef9c3','#92400e'],['corrected','#dbeafe','#1d4ed8'],['confirmed','#ede9fe','#6d28d9']].map(([s,bg,color]) => (
          <div key={s} style={{ padding: '6px 14px', borderRadius: 10, background: bg, color, fontSize: 12, fontWeight: 600 }}>{counts[s]||0} {s}</div>
        ))}
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 16, flexWrap: 'wrap' }}>
        <select value={catFilter}    onChange={e => setCatFilter(e.target.value)}    style={{ ...inp, width: 180 }}><option value="">All categories</option>{CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}</select>
        <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} style={{ ...inp, width: 160 }}><option value="">All statuses</option>{['active','flagged','corrected','confirmed'].map(s => <option key={s} value={s}>{s}</option>)}</select>
        <button onClick={load} style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>{loading ? <Spinner size={12}/> : '↻'} Refresh</button>
      </div>
      <ErrMsg msg={listError} />
      {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 40 }}><Spinner size={28}/></div>}
      {!loading && reports.length === 0 && !listError && <div style={{ textAlign: 'center', padding: 40, background: '#fff', borderRadius: 12, border: '1px dashed #c7c4d6', color: '#64748b' }}><p style={{ fontSize: 14 }}>No reports match the current filters.</p></div>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        {reports.map(r => (
          <div key={r.id} style={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, padding: '12px 16px' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}><StatusBadge status={r.status} /><span style={{ fontSize: 13, fontWeight: 600, color: '#1e1f3b' }}>{r.pincode} · {r.category}</span></div>
                <div style={{ fontSize: 12, color: '#64748b', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                  <span>Cases: {r.case_count}</span>
                  <span>Referral: {r.urgent_referral?.replace('_', ' ') || '—'}</span>
                  <span>Date: {formatDate(r.reported_date)}</span>
                  <span>Mode: {r.mode}</span>
                </div>
              </div>
              {r.status === 'active' && (
                <button onClick={() => { setFlagging(r.id); setFlagReason(''); setFlagMessage(''); setFlagError(''); }} style={btn({ background: '#fff1f2', border: '1px solid #fca5a5', color: '#dc2626', fontSize: 11 })}>🚩 Flag</button>
              )}
            </div>
            {flagging === r.id && (
              <div style={{ marginTop: 12, padding: '12px 14px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 8 }}>
                <p style={{ fontSize: 12, fontWeight: 600, color: '#991b1b', margin: '0 0 8px' }}>Flag this report for contributor review</p>
                <div style={{ marginBottom: 8 }}><label style={lbl}>Reason code *</label><input value={flagReason} onChange={e => setFlagReason(e.target.value)} placeholder="e.g. data_quality" style={inp} /></div>
                <div style={{ marginBottom: 10 }}><label style={lbl}>Message to contributor *</label><textarea value={flagMessage} onChange={e => setFlagMessage(e.target.value)} placeholder="Please verify the case count…" rows={2} style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} /></div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={submitFlag} disabled={flagSaving} style={btn({ background: '#dc2626', color: '#fff', opacity: flagSaving ? 0.7 : 1 })}>{flagSaving ? <><Spinner size={12}/> Flagging…</> : 'Submit flag'}</button>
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

// ══════════════════════════════════════════════════════════════════════════════
// Community Hotspots tab
// ══════════════════════════════════════════════════════════════════════════════

function HotspotsTab() {
  // Filter state
  const [period,   setPeriod]   = useState('7d');
  const [category, setCategory] = useState('all');

  // Data state
  const [hotspots, setHotspots] = useState([]);
  const [meta,     setMeta]     = useState(null);
  const [loading,  setLoading]  = useState(false);
  const [error,    setError]    = useState('');

  // Investigation panel
  const [invPincode, setInvPincode] = useState(null);  // null = closed

  // Map refs
  const mapRef         = useRef(null);
  const leafletRef     = useRef(null);
  const markerLayerRef = useRef(null);

  // ── Fetch ─────────────────────────────────────────────────────────────────
  const fetchHotspots = useCallback(async (p, c) => {
    setLoading(true); setError('');
    try {
      const res = await apiFetch(`/api/hotspots?period=${p}&category=${c}`);
      if (res.status === 403) { setError('Access denied.'); return; }
      if (!res.ok) {
        const b = await res.json().catch(() => ({}));
        setError(b.detail || `Server error ${res.status}`);
        return;
      }
      const data = await res.json();
      setHotspots(data.hotspots || []);
      setMeta(data.meta || null);
    } catch (err) {
      setError('Could not load hotspot data. ' + err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { fetchHotspots(period, category); }, [period, category, fetchHotspots]);

  // ── Leaflet init (once) ───────────────────────────────────────────────────
  useEffect(() => {
    if (!mapRef.current || leafletRef.current) return;

    const map = L.map(mapRef.current, { center: DEFAULT_CENTER, zoom: DEFAULT_ZOOM });

    // OpenFreeMap Positron via MapLibre-GL-Leaflet adapter
    L.maplibreGL({ style: OFM_STYLE, attribution: OFM_ATTRIBUTION }).addTo(map);

    markerLayerRef.current = L.layerGroup().addTo(map);
    leafletRef.current     = map;

    return () => {
      if (leafletRef.current) { leafletRef.current.remove(); leafletRef.current = null; }
      markerLayerRef.current = null;
    };
  }, []);

  // ── Update markers and fit map ───────────────────────────────────────────
  useEffect(() => {
    if (!markerLayerRef.current) return;

    // Tell Leaflet to recompute its size now that the container may have
    // gone from display:none → display:block.
    if (leafletRef.current) {
      leafletRef.current.invalidateSize();
    }

    markerLayerRef.current.clearLayers();

    // Scale marker diameter: min 10 px for 1 report, max 36 px for the highest count.
    const maxReports = hotspots.reduce((m, h) => Math.max(m, h.current_reports || 0), 1);

    const latlngs = [];

    for (const h of hotspots) {
      const coord = PINCODE_COORDS[h.pincode];
      if (!coord) continue;

      const color = HOTSPOT_STATUS_COLOR[h.status] || '#94a3b8';

      // Size proportional to current_reports: 10 px at 0, 36 px at max.
      const norm = maxReports > 0 ? (h.current_reports || 0) / maxReports : 0;
      const size = Math.round(10 + norm * 26);   // 10–36 px diameter
      const half = Math.round(size / 2);

      const icon = L.divIcon({
        className: '',
        html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.35);opacity:0.90"></div>`,
        iconSize:   [size, size],
        iconAnchor: [half, half],
      });

      const popup = L.popup({ maxWidth: 220 }).setContent(
        `<div style="font-family:system-ui,sans-serif;font-size:12px;">
          <strong style="font-size:13px">${h.pincode}</strong>
          ${coord.label ? ` — ${coord.label}` : ''}<br>
          <span style="display:inline-block;margin:3px 0;padding:2px 7px;border-radius:999px;background:${color}22;color:${color};font-weight:600;">${h.status}</span><br>
          Current reports: ${h.current_reports} &nbsp;|&nbsp; Cases: ${h.current_cases}<br>
          Contributors: ${h.current_contributors}<br>
          Flagged: ${h.flagged_count}
        </div>`
      );

      L.marker([coord.lat, coord.lng], { icon }).bindPopup(popup).addTo(markerLayerRef.current);
      latlngs.push([coord.lat, coord.lng]);
    }

    // Fit the map to all placed markers, capped at zoom 13 so a single
    // marker doesn't snap to street level.
    if (latlngs.length > 0 && leafletRef.current) {
      leafletRef.current.fitBounds(L.latLngBounds(latlngs), {
        maxZoom: 13,
        padding: [40, 40],
      });
    }
  }, [hotspots]);

  // ── Derived lists ─────────────────────────────────────────────────────────
  const needsReview      = hotspots.filter(h => h.status === 'Needs review');
  const notEnoughHistory = hotspots.filter(h => h.status === 'Not enough history');
  const belowThreshold   = hotspots.filter(h => h.status === 'Below threshold');
  const noCoords         = hotspots.filter(h => !PINCODE_COORDS[h.pincode]);

  return (
    <div>
      {/* ── Disclaimer ──────────────────────────────────────────────────── */}
      <div style={{ padding: '8px 14px', borderRadius: 10, background: '#fffbeb', border: '1px solid #fcd34d', fontSize: 12, color: '#78350f', marginBottom: 16 }}>
        ⚠ <strong>Prototype thresholds — not clinically validated.</strong>{' '}
        "Needs review" indicates a <em>potential emerging trend</em> only.
        These figures should not be used to confirm or deny any health condition.
      </div>

      {/* ── Filters ─────────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 16, alignItems: 'flex-end' }}>
        <div>
          <label style={lbl}>Period</label>
          <select value={period} onChange={e => setPeriod(e.target.value)} style={{ ...inp, width: 160 }}>
            <option value="7d">Last 7 days</option>
            <option value="14d">Last 14 days</option>
            <option value="30d">Last 30 days</option>
          </select>
        </div>
        <div>
          <label style={lbl}>Category</label>
          <select value={category} onChange={e => setCategory(e.target.value)} style={{ ...inp, width: 190 }}>
            <option value="all">All categories</option>
            {CATEGORIES.map(c => <option key={c} value={c} style={{ textTransform: 'capitalize' }}>{c.charAt(0).toUpperCase()+c.slice(1)}</option>)}
          </select>
        </div>
        <button onClick={() => fetchHotspots(period, category)} disabled={loading}
          style={btn({ background: '#fff', border: '1px solid #e2e8f0', color: '#475569' })}>
          {loading ? <Spinner size={12}/> : '↻'} Refresh
        </button>
        {meta && (
          <span style={{ fontSize: 11, color: '#64748b', alignSelf: 'flex-end', paddingBottom: 7 }}>
            {meta.current_start} → {
              // current_end is the exclusive Firestore upper bound (today + 1).
              // Subtract 1 day to show the inclusive last date (today).
              (() => {
                const d = new Date(meta.current_end);
                d.setDate(d.getDate() - 1);
                return d.toISOString().slice(0, 10);
              })()
            } (IST)
          </span>
        )}
      </div>

      {/* ── States ──────────────────────────────────────────────────────── */}
      {loading && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 48 }}>
          <Spinner size={32}/>
        </div>
      )}
      {!loading && error && (
        <div style={{ padding: '12px 16px', borderRadius: 10, background: '#fef2f2', border: '1px solid #fca5a5', color: '#b91c1c', fontSize: 13 }} role="alert">
          {error}
        </div>
      )}
      {!loading && !error && hotspots.length === 0 && (
        <div style={{ textAlign: 'center', padding: 48, background: '#fff', borderRadius: 14, border: '1px dashed #c7c4d6', color: '#64748b' }}>
          <p style={{ fontSize: 15, fontWeight: 600, margin: '0 0 6px' }}>No data for the selected period and category.</p>
          <p style={{ fontSize: 13, margin: 0 }}>Contributors need to submit reports before hotspot data appears here.</p>
        </div>
      )}

      {/* Map container: always rendered so the Leaflet useEffect ([] deps)
          can initialise the map as soon as the DOM exists. Hidden with CSS
          when there is no data — the map instance stays alive and invalidates
          its size when it becomes visible again. */}
      <div
        ref={mapRef}
        style={{
          height:        420,
          borderRadius:  14,
          border:        '1px solid #e2e8f0',
          marginBottom:  20,
          boxShadow:     '0 2px 12px rgba(88,86,214,0.08)',
          // overflow hidden clips Leaflet's tile/GL canvas — use a wrapper
          // div for border-radius and keep the map container unclipped.
          display:       (!loading && !error && hotspots.length > 0) ? 'block' : 'none',
        }}
        aria-label="Community hotspot map — potential emerging trends by pincode"
      />

      {!loading && !error && hotspots.length > 0 && (
        <>

          {/* Legend */}
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', marginBottom: 16, fontSize: 12 }}>
            {Object.entries(HOTSPOT_STATUS_COLOR).map(([label, color]) => (
              <span key={label} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <span style={{ width: 10, height: 10, borderRadius: '50%', background: color, flexShrink: 0 }} />
                {label}
              </span>
            ))}
            {noCoords.length > 0 && (
              <span style={{ color: '#94a3b8' }}>
                ⚠ {noCoords.length} pincode{noCoords.length > 1 ? 's' : ''} without coordinates (shown in table only)
              </span>
            )}
          </div>

          {/* ── "Needs review" summary ─────────────────────────────────── */}
          {needsReview.length > 0 && (
            <div style={{ padding: '12px 16px', background: '#fef2f2', border: '1px solid #fca5a5', borderRadius: 12, marginBottom: 20 }}>
              <p style={{ fontSize: 13, fontWeight: 700, color: '#991b1b', margin: '0 0 6px' }}>
                {needsReview.length} pincode{needsReview.length > 1 ? 's' : ''} with a potential emerging trend
              </p>
              <p style={{ fontSize: 11, color: '#7f1d1d', margin: 0 }}>
                "Needs review" means the threshold criteria were met — no clinical interpretation is implied.
                Click "Investigate" on any row or marker to view the full breakdown and record a decision.
              </p>
            </div>
          )}

          {/* ── "Not enough history" section ──────────────────────────── */}
          {notEnoughHistory.length > 0 && (
            <div style={{ marginBottom: 20 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, color: '#78350f', margin: '0 0 10px' }}>
                Not enough history ({notEnoughHistory.length})
              </h3>
              <PincodeTable hotspots={notEnoughHistory} onInvestigate={setInvPincode} />
            </div>
          )}

          {/* ── Full table ────────────────────────────────────────────── */}
          <h3 style={{ fontSize: 14, fontWeight: 700, color: '#1e1f3b', margin: '0 0 10px' }}>
            All pincodes — current period
          </h3>
          <PincodeTable hotspots={hotspots} highlightNeeds onInvestigate={setInvPincode} />

          {/* Attribution */}
          <p style={{ fontSize: 11, color: '#94a3b8', marginTop: 16 }}>
            Map: <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer" style={{ color: '#94a3b8' }}>OpenFreeMap</a>{' '}
            © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer" style={{ color: '#94a3b8' }}>OpenStreetMap contributors</a>.
            Aggregate pincode-level data only. No patient locations are displayed.
          </p>
        </>
      )}

      {/* ── Investigation panel ──────────────────────────────────────────── */}
      {invPincode && (
        <InvestigationPanel
          pincode={invPincode}
          period={period}
          category={category}
          onClose={() => setInvPincode(null)}
        />
      )}
    </div>
  );
}

// ── Pincode data table ────────────────────────────────────────────────────────
function PincodeTable({ hotspots, highlightNeeds = false, onInvestigate }) {
  if (hotspots.length === 0) return null;

  const HS_COLOR = { 'Needs review': '#dc2626', 'Not enough history': '#d97706', 'Below threshold': '#16a34a' };

  return (
    <div style={{ overflowX: 'auto', borderRadius: 12, border: '1px solid #e2e8f0' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 12, background: '#fff' }}>
        <thead>
          <tr style={{ background: '#f8fafc', borderBottom: '1px solid #e2e8f0' }}>
            {['Pincode','Status','Curr reports','Curr cases','Prev reports','Prev cases','Contributors','Urg. ref. yes','Flagged','No coords',''].map(h => (
              <th key={h} style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: '#475569', fontSize: 11, whiteSpace: 'nowrap' }}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {hotspots.map((h, i) => {
            const noCoord   = !PINCODE_COORDS[h.pincode];
            const needsRev  = h.status === 'Needs review';
            const rowBg     = highlightNeeds && needsRev ? '#fff5f5' : i % 2 === 0 ? '#fff' : '#fafafa';
            const color     = HS_COLOR[h.status] || '#475569';
            return (
              <tr key={h.pincode} style={{ borderBottom: '1px solid #f1f5f9', background: rowBg }}>
                <td style={{ padding: '8px 10px', fontWeight: 700 }}>{h.pincode}</td>
                <td style={{ padding: '8px 10px', color, fontWeight: 600 }}>{h.status}</td>
                <td style={{ padding: '8px 10px' }}>{h.current_reports}</td>
                <td style={{ padding: '8px 10px' }}>{h.current_cases}</td>
                <td style={{ padding: '8px 10px' }}>{h.previous_reports}</td>
                <td style={{ padding: '8px 10px' }}>{h.previous_cases}</td>
                <td style={{ padding: '8px 10px' }}>{h.current_contributors}</td>
                <td style={{ padding: '8px 10px' }}>{h.urgent_referral_yes}</td>
                <td style={{ padding: '8px 10px' }}>{h.flagged_count}</td>
                <td style={{ padding: '8px 10px', color: noCoord ? '#dc2626' : '#16a34a' }}>{noCoord ? 'Yes' : '—'}</td>
                <td style={{ padding: '8px 6px' }}>
                  {onInvestigate && (
                    <button onClick={() => onInvestigate(h.pincode)}
                      style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, border: '1px solid #c7c4d6', background: '#fff', cursor: 'pointer', color: '#5856D6', fontWeight: 600, whiteSpace: 'nowrap' }}>
                      Investigate →
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ── Investigation panel ───────────────────────────────────────────────────────
function InvestigationPanel({ pincode, period, category, onClose }) {
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(true);
  const [error,   setError]   = useState('');

  // Decision state
  const [decision,     setDecision]     = useState('');
  const [note,         setNote]         = useState('');
  const [saving,       setSaving]       = useState(false);
  const [saveError,    setSaveError]    = useState('');
  const [saveOk,       setSaveOk]       = useState('');
  const [pastDecision, setPastDecision] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setError('');
    apiFetch(`/api/hotspots/${pincode}/investigate?period=${period}&category=${category}`)
      .then(r => r.ok ? r.json() : r.json().then(b => Promise.reject(b.detail || `Error ${r.status}`)))
      .then(d => { if (!cancelled) { setData(d); setLoading(false); } })
      .catch(e => { if (!cancelled) { setError(String(e)); setLoading(false); } });

    // Also fetch the most recent past decision (404 = none, that's fine)
    apiFetch(`/api/hotspots/${pincode}/decision`)
      .then(r => r.status === 404 ? null : r.json())
      .then(d => { if (!cancelled && d) setPastDecision(d); })
      .catch(() => {});

    return () => { cancelled = true; };
  }, [pincode, period, category]);

  const submitDecision = async () => {
    if (!decision) { setSaveError('Select Follow up or Dismissed.'); return; }
    setSaving(true); setSaveError(''); setSaveOk('');
    try {
      const res  = await apiFetch(`/api/hotspots/${pincode}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, note, period, category }),
      });
      const body = await res.json();
      if (!res.ok) { setSaveError(body.detail || `Error ${res.status}`); return; }
      setSaveOk(`Decision "${decision}" saved. Status at time of save: ${body.status_at_decision}.`);
      setPastDecision({ ...body, note, warning: 'This decision was just recorded.' });
      setDecision(''); setNote('');
    } catch (err) { setSaveError('Could not save: ' + err.message); }
    finally { setSaving(false); }
  };

  const inclusiveEnd = data
    ? (() => { const d = new Date(data.current_end); d.setDate(d.getDate()-1); return d.toISOString().slice(0,10); })()
    : '';

  return (
    <div style={{
      position: 'fixed', inset: 0, zIndex: 2000,
      background: 'rgba(15,16,40,0.55)', backdropFilter: 'blur(4px)',
      display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
    }} onClick={e => e.target === e.currentTarget && onClose()}>
      <div style={{
        background: '#fff', borderRadius: 18, width: '100%', maxWidth: 620,
        maxHeight: '90vh', display: 'flex', flexDirection: 'column',
        boxShadow: '0 24px 64px rgba(0,0,0,0.28)',
      }}>
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 20px', borderBottom: '1px solid #f1f5f9', flexShrink: 0 }}>
          <div>
            <span style={{ fontSize: 15, fontWeight: 700, color: '#1e1f3b' }}>Pincode {pincode}</span>
            <span style={{ marginLeft: 10, fontSize: 11, color: '#64748b' }}>{period} · {category}</span>
          </div>
          <button onClick={onClose} style={{ fontSize: 18, color: '#94a3b8', background: 'none', border: 'none', cursor: 'pointer' }}>✕</button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 20px' }}>
          {loading && <div style={{ display: 'flex', justifyContent: 'center', padding: 32 }}><Spinner size={28}/></div>}
          {error   && <ErrMsg msg={error} />}

          {data && !loading && !error && (
            <>
              {/* Period */}
              <p style={{ fontSize: 11, color: '#64748b', margin: '0 0 14px' }}>
                Current: {data.current_start} → {inclusiveEnd} &nbsp;|&nbsp;
                Previous: {data.previous_start} → {data.previous_end && (() => {
                  const d = new Date(data.previous_end); d.setDate(d.getDate()-1); return d.toISOString().slice(0,10);
                })()}
              </p>

              {/* Counts */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10, marginBottom: 16 }}>
                {[
                  ['Curr reports',  data.current_reports],
                  ['Curr cases',    data.current_cases],
                  ['Prev reports',  data.previous_reports],
                  ['Flagged',       data.flagged_count],
                ].map(([label, val]) => (
                  <div key={label} style={{ background: '#f8fafc', borderRadius: 10, padding: '10px 12px' }}>
                    <p style={{ fontSize: 10, fontWeight: 600, color: '#64748b', margin: 0 }}>{label.toUpperCase()}</p>
                    <p style={{ fontSize: 22, fontWeight: 800, color: '#1e1f3b', margin: '2px 0 0' }}>{val}</p>
                  </div>
                ))}
              </div>

              {/* Urgent referral */}
              <div style={{ display: 'flex', gap: 10, marginBottom: 16 }}>
                {[['yes','#dc2626'],['no','#16a34a'],['not_assessed','#64748b']].map(([k, color]) => (
                  <div key={k} style={{ background: '#f8fafc', borderRadius: 8, padding: '8px 12px', flex: 1 }}>
                    <p style={{ fontSize: 10, color: '#64748b', margin: 0, fontWeight: 600 }}>REFERRAL {k.replace('_',' ').toUpperCase()}</p>
                    <p style={{ fontSize: 20, fontWeight: 700, color, margin: '2px 0 0' }}>{data.urgent_referral?.[k] ?? 0}</p>
                  </div>
                ))}
              </div>

              {/* Category breakdown */}
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 11, fontWeight: 600, color: '#64748b', margin: '0 0 8px' }}>CATEGORY BREAKDOWN (cases, current)</p>
                {Object.entries(data.category_breakdown || {}).map(([cat, cases]) => (
                  <div key={cat} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5 }}>
                    <span style={{ width: 90, fontSize: 12, color: '#475569', textTransform: 'capitalize' }}>{cat}</span>
                    <div style={{ flex: 1, background: '#f1f5f9', borderRadius: 4, height: 8, overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${data.current_cases > 0 ? Math.round(cases/data.current_cases*100) : 0}%`, background: '#5856D6', borderRadius: 4 }} />
                    </div>
                    <span style={{ fontSize: 12, fontWeight: 600, color: '#1e1f3b', width: 28, textAlign: 'right' }}>{cases}</span>
                  </div>
                ))}
              </div>

              {/* Daily trend */}
              <div style={{ marginBottom: 16 }}>
                <p style={{ fontSize: 11, fontWeight: 600, color: '#64748b', margin: '0 0 8px' }}>DAILY TREND — REPORTS (current period)</p>
                <div style={{ display: 'flex', alignItems: 'flex-end', gap: 3, height: 60 }}>
                  {(data.daily_trend || []).map(({ date: d, reports: r }) => {
                    const maxR = Math.max(...(data.daily_trend || []).map(x => x.reports), 1);
                    const pct  = Math.round((r / maxR) * 100);
                    return (
                      <div key={d} title={`${d}: ${r} report${r!==1?'s':''}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                        <div style={{ width: '70%', background: r > 0 ? '#5856D6' : '#e2e8f0', borderRadius: '3px 3px 0 0', height: `${Math.max(pct, r > 0 ? 8 : 2)}%`, transition: 'height 0.2s' }} />
                        <span style={{ fontSize: 9, color: '#94a3b8', marginTop: 2 }}>{d.slice(8)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Report list (abbreviated) */}
              {data.reports?.length > 0 && (
                <div style={{ marginBottom: 16 }}>
                  <p style={{ fontSize: 11, fontWeight: 600, color: '#64748b', margin: '0 0 8px' }}>REPORTS ({data.reports.length})</p>
                  <div style={{ maxHeight: 180, overflowY: 'auto', borderRadius: 8, border: '1px solid #e2e8f0' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                      <thead>
                        <tr style={{ background: '#f8fafc' }}>
                          {['Date','Category','Cases','Referral','Status'].map(h => (
                            <th key={h} style={{ padding: '6px 8px', textAlign: 'left', fontWeight: 600, color: '#64748b' }}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.reports.map((r, i) => (
                          <tr key={r.id || i} style={{ borderTop: '1px solid #f1f5f9' }}>
                            <td style={{ padding: '5px 8px' }}>{r.reported_date}</td>
                            <td style={{ padding: '5px 8px', textTransform: 'capitalize' }}>{r.category}</td>
                            <td style={{ padding: '5px 8px' }}>{r.case_count}</td>
                            <td style={{ padding: '5px 8px' }}>{(r.urgent_referral||'').replace('_',' ')}</td>
                            <td style={{ padding: '5px 8px' }}><StatusBadge status={r.status} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Past decision */}
              {pastDecision && (
                <div style={{ marginBottom: 16, padding: '10px 14px', background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10 }}>
                  <p style={{ fontSize: 11, fontWeight: 700, color: '#475569', margin: '0 0 4px' }}>PREVIOUS DECISION</p>
                  <p style={{ fontSize: 13, fontWeight: 700, color: '#1e1f3b', margin: '0 0 2px' }}>
                    {pastDecision.decision}
                    {pastDecision.note && <span style={{ fontWeight: 400, color: '#64748b' }}> — {pastDecision.note}</span>}
                  </p>
                  <p style={{ fontSize: 11, color: '#94a3b8', margin: 0 }}>
                    {pastDecision.decided_at ? new Date(pastDecision.decided_at).toLocaleString('en-IN') : ''} · Status at save: {pastDecision.status_at_decision}
                  </p>
                  <p style={{ fontSize: 11, color: '#d97706', margin: '4px 0 0', fontStyle: 'italic' }}>
                    ⚠ {pastDecision.warning}
                  </p>
                </div>
              )}

              {/* Decision form — only for "Needs review" */}
              {data.current_reports >= 1 && (
                <div style={{ padding: '14px 16px', background: '#fafafa', border: '1px solid #e2e8f0', borderRadius: 12 }}>
                  <p style={{ fontSize: 12, fontWeight: 700, color: '#1e1f3b', margin: '0 0 10px' }}>Record a decision</p>
                  <p style={{ fontSize: 11, color: '#64748b', margin: '0 0 10px' }}>
                    "Needs review" indicates a <em>potential emerging trend</em> only — not a clinical diagnosis.
                  </p>
                  <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
                    {['Follow up', 'Dismissed'].map(d => (
                      <button key={d} onClick={() => setDecision(d)}
                        style={{ flex: 1, padding: '8px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                          border: `2px solid ${decision === d ? '#5856D6' : '#e2e8f0'}`,
                          background: decision === d ? 'rgba(88,86,214,0.08)' : '#fff',
                          color: decision === d ? '#5856D6' : '#475569',
                        }}>
                        {d}
                      </button>
                    ))}
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    <label style={lbl}>Note (optional)</label>
                    <textarea value={note} onChange={e => setNote(e.target.value)} rows={2} maxLength={1000}
                      placeholder="Any additional context…"
                      style={{ ...inp, resize: 'vertical', fontFamily: 'inherit' }} />
                  </div>
                  <button onClick={submitDecision} disabled={saving || !decision}
                    style={btn({ background: saving || !decision ? '#c7c4d6' : '#5856D6', color: '#fff', cursor: saving || !decision ? 'not-allowed' : 'pointer', width: '100%', justifyContent: 'center' })}>
                    {saving ? <><Spinner size={12}/> Saving…</> : 'Save decision'}
                  </button>
                  <ErrMsg msg={saveError} />
                  <OkMsg  msg={saveOk}   />
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
