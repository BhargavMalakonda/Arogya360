# Arogya 360 / Arogya Pulse — Developer Handoff

> Written December 2026. Covers the full codebase as of the Arogya Pulse build.

---

## 1. What the app does

**Arogya 360** is a preventive-health platform with two distinct products on a shared backend:

### Patient app (Arogya 360)
Mobile-first PWA. Patients sign up, complete onboarding, run a symptom triage via a Gemini-powered chat, view their history, and get prevention tips. A weekly "Cure AI" check-in feature generates a short AI response. `assessments` and `users/{uid}/checkins` are the core patient collections.

### Community insights product (Arogya Pulse)
Hospital-facing SPA. Private hospitals subscribe, each gets an `organisations` document and a `hospital_admin` account. The admin creates `contributor` accounts. Contributors submit aggregate case reports (by pincode and category). The admin views hotspot aggregations, investigates pincodes, records Follow-up / Dismissed decisions. A `platform_admin` (the founder) manages all hospitals.

**Data boundary**: Pulse reads only `health_reports`. It never reads `assessments`. Patient triage data and community health data are kept separate at the query level in every backend route.

---

## 2. Folder layout

```
/
├── backend/                FastAPI backend (Python 3.12)
│   ├── app/
│   │   ├── core/
│   │   │   ├── auth.py          Token verification, role guards, get_org_user()
│   │   │   ├── firebase.py      Admin SDK initialisation
│   │   │   ├── triage_engine.py Gemini triage logic
│   │   │   └── prevention.py    Prevention tip injection
│   │   ├── routes/
│   │   │   ├── hotspots.py      GET /api/hotspots  (hospital_admin)
│   │   │   ├── investigate.py   GET /api/hotspots/{pin}/investigate  (hospital_admin)
│   │   │   ├── decisions.py     POST/GET /api/hotspots/{pin}/decision  (hospital_admin)
│   │   │   ├── reports.py       POST/GET /api/reports, GET /api/reports/org
│   │   │   ├── corrections.py   POST /api/corrections/flag|respond
│   │   │   ├── platform.py      /api/platform/hospitals  (platform_admin)
│   │   │   ├── org_contributors.py  /api/org/contributors  (hospital_admin)
│   │   │   ├── triage.py        Patient triage endpoints
│   │   │   ├── checkins.py      Cure AI weekly check-in
│   │   │   ├── community.py     Community stats for triage context
│   │   │   ├── summary.py       Shareable assessment summaries
│   │   │   └── health.py        /api/health ping
│   │   ├── data/               JSON knowledge bases (triage, schemes, prevention)
│   │   └── main.py             App factory, CORS, router registration
│   ├── scripts/
│   │   ├── create_founder.py    Bootstrap the platform_admin account
│   │   ├── seed_hotspot_test.py Submit fake reports for testing hotspots
│   │   ├── remove_seed_reports.py  Remove reports created by the seed script
│   │   └── isolation_check.py   Live smoke-test of org isolation
│   ├── tests/                  Pytest suite (fake Firebase, no network)
│   ├── requirements.txt
│   └── .env.example
│
├── frontend/               Vite + React 19 SPA / PWA
│   ├── src/
│   │   ├── pages/
│   │   │   ├── Auth.jsx         Sign-in / sign-up
│   │   │   ├── Onboarding.jsx   Patient profile setup
│   │   │   ├── Home.jsx         Patient home
│   │   │   ├── Triage.jsx       Symptom triage chat
│   │   │   ├── HospitalAdminPage.jsx  Pulse dashboard (Overview, Contributors,
│   │   │   │                          Reports, Community Hotspots, Outreach)
│   │   │   ├── founder/
│   │   │   │   └── FounderPage.jsx    Platform admin dashboard
│   │   │   └── dashboard/       Contributor entry + submissions pages
│   │   ├── context/
│   │   │   └── AuthContext.jsx  Firebase Auth + token claims + Firestore profile
│   │   ├── lib/
│   │   │   ├── firebase.js      Firebase client SDK initialisation
│   │   │   └── reportQueue.js   IndexedDB offline queue (owner_uid scoped)
│   │   ├── hooks/
│   │   │   └── useOfflineSync.js  Auto-sync queued reports on reconnect
│   │   └── data/
│   │       └── pincodeCoordinates.json  10 Chennai-area pincodes with lat/lng
│   ├── .env.example
│   └── vite.config.js
│
├── firestore.rules         Firestore security rules
├── firestore.indexes.json  All composite indexes
├── firebase.json           Firebase project config
└── docs/                   Architecture and planning documents
```

---

## 3. Local setup

### Prerequisites
- Python 3.12, Node.js ≥ 18, npm ≥ 9
- A Firebase project with Authentication (email/password) and Firestore enabled
- A service-account JSON downloaded from Firebase Console → Project Settings → Service Accounts

### Backend

```bash
cd backend
python -m venv venv
# Windows:
venv\Scripts\activate
# macOS/Linux:
source venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Fill in .env — see required variables below
uvicorn app.main:app --reload
```

**Required backend env variables** (all in `backend/.env`):

| Variable | Where to get it |
|---|---|
| `FIREBASE_PROJECT_ID` | Service-account JSON → `project_id` |
| `FIREBASE_CLIENT_EMAIL` | Service-account JSON → `client_email` |
| `FIREBASE_PRIVATE_KEY` | Service-account JSON → `private_key` (replace real newlines with `\n`) |
| `GEMINI_API_KEY` | Google AI Studio → API keys |
| `FIREBASE_WEB_API_KEY` | Firebase Console → Project Settings → General → Web API Key (used by scripts only, not by the backend server itself) |
| `FOUNDER_EMAIL` | The email you want for the platform_admin account (scripts only) |
| `FOUNDER_PASSWORD` | The initial password for the platform_admin (scripts only) |

> `FIREBASE_PRIVATE_KEY` must be on a single line with literal `\n` characters. python-dotenv handles quote-stripping; do not add extra quotes.

### Frontend

```bash
cd frontend
npm install
cp .env.example .env
# Fill in .env — see required variables below
npm run dev
```

**Required frontend env variables** (all in `frontend/.env`):

| Variable | Where to get it |
|---|---|
| `VITE_API_BASE_URL` | Your backend URL, e.g. `http://localhost:8000` |
| `VITE_FIREBASE_API_KEY` | Firebase Console → Project Settings → Web app config |
| `VITE_FIREBASE_AUTH_DOMAIN` | Same |
| `VITE_FIREBASE_PROJECT_ID` | Same |
| `VITE_FIREBASE_STORAGE_BUCKET` | Same |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Same |
| `VITE_FIREBASE_APP_ID` | Same |
| `VITE_GOOGLE_MAPS_API_KEY` | Google Cloud Console → Maps JavaScript API + Places API (new) |

> `VITE_CARTO_API_KEY` appeared in older code and `.env.example` files. It has been removed. Do not add it.

### Bootstrap the founder account (once per project)

```bash
cd backend
# FOUNDER_EMAIL and FOUNDER_PASSWORD must be set in .env or the shell
python scripts/create_founder.py
```

---

## 4. Deployment

### Backend — Render (or any container host)

- Build command: `pip install -r requirements.txt`
- Start command: `uvicorn app.main:app --host 0.0.0.0 --port $PORT`
- Set all backend env variables in the Render dashboard (Environment tab).
- The service must be able to reach the Firebase/Firestore APIs over the internet (no VPC restriction needed).

### Frontend — Vercel

- Root directory: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- Set all `VITE_*` env variables in the Vercel dashboard.
- `VITE_API_BASE_URL` must point to your Render (or other) backend URL.

### Firestore rules and indexes

```bash
# Install Firebase CLI once: npm install -g firebase-tools
firebase login
firebase deploy --only firestore:rules
firebase deploy --only firestore:indexes
```

Both files are in the repo root: `firestore.rules` and `firestore.indexes.json`.

---

## 5. Running the tests

### Backend unit tests (no network, no Firebase credentials required)

```bash
cd backend
.\venv\Scripts\activate   # or source venv/bin/activate
python -m pytest tests -v
```

138 tests across 6 files. All use an in-process fake for Firebase Auth and Firestore (`backend/tests/conftest.py`). No real Firebase credentials are needed.

### Frontend build check

```bash
cd frontend
npm run build
```

### Live isolation smoke-test (`isolation_check.py`)

Requires the backend running and four real accounts (two hospital admins, two contributors in separate hospitals):

```bash
cd backend
# Set FIREBASE_WEB_API_KEY in .env or the shell
python scripts/isolation_check.py
```

The script prompts for four email/password pairs using `getpass` (no echo). It runs 15–20 cross-org attacks and prints `PASS [status]` or `FAIL [status]` per check with a summary at the end. Exit code 0 = all pass.

---

## 6. Feature status

### Checked by tests or code reading

| Feature | Status | Evidence |
|---|---|---|
| Three roles: `platform_admin`, `hospital_admin`, `contributor` | **Built** | `auth.py` `ALLOWED_ROLES`; `require_role` / `get_org_user` dependencies |
| `org_id` from verified token only, never from request | **Built** | All report/correction/hotspot/investigate routes use `current_user["org_id"]`; body field ignored (`test_isolation.py::TestQueryParamInjection`) |
| Disabled user → 401; inactive org → 401 | **Built** | `auth.py get_org_user`; `test_rbac.py::TestRevokedOrDisabledUser`; `test_reports_corrections.py::test_inactive_org_gets_401` |
| Token revocation on disable, Auth sync on re-enable | **Built** | `org_contributors.py` calls `update_user` + `revoke_refresh_tokens`; `test_auth_sync.py` 8 tests |
| Founder dashboard: create hospital + admin, list with contributor counts, set limit, enable/disable | **Built** | `platform.py`; `FounderPage.jsx`; `test_rbac.py::TestPlatformAdminSmoke` |
| Random admin password, never returned or logged | **Built** | `platform.py` uses `del password` in `finally`; password absent from response keys (`test_rbac.py`) |
| Contributor limit enforced in transaction | **Built** | `org_contributors.py _run()`; `test_rbac.py::TestContributorLimit` 3 tests |
| Re-enable enforces limit in transaction | **Built** | `org_contributors.py _run_enable()`; `test_rbac.py::TestReenableLimit` 3 tests |
| Count inside transaction uses `transaction=txn` | **Built** | Source-inspection tests `test_rbac.py::TestTransactionCountUsesTransaction` |
| No orphan org on auth failure | **Built** | `platform.py` deletes org in `except`; `test_rbac.py::TestNoOrphanOrgOnAuthFailure` |
| Report submit stores `org_id`, `urgent_referral` (not `esi_level`) | **Built** | `reports.py`; `test_reports_corrections.py::test_urgent_referral_field_stored_and_returned` |
| Idempotency keyed on `(client_report_id, uploader_uid, org_id)` | **Built** | `reports.py`; `test_reports_corrections.py::TestIdempotencyOrgScope` 3 tests |
| Contributor sees only own reports; hospital_admin sees only own org | **Built** | `reports.py` Firestore queries; `test_isolation.py::TestHospitalAdminCrossOrgReport` 8 tests |
| `/api/corrections/flag` org-scoped; returns 404 for other org | **Built** | `corrections.py`; `test_isolation.py::test_admin_a_cannot_flag_org_b_report` |
| `/api/corrections/respond` ownership + org check | **Built** | `corrections.py`; `test_isolation.py::TestContributorSameOrgIsolation` |
| platform_admin cannot read report contents | **Built** | `test_isolation.py::TestPlatformAdminCannotReadReports` 4 tests |
| Offline queue scoped to `owner_uid` | **Built** | `reportQueue.js` DB v2 `by_owner` index; `useOfflineSync.js` passes `currentUid` |
| Hotspot aggregation: `reported_date` in IST, today included, equal-length periods | **Built** | `hotspots.py _window_dates`; `test_hotspots.py::TestPeriodBoundaries` 8 tests |
| Thresholds read from org document, defaults if absent | **Built** | `hotspots.py _load_thresholds`; `test_hotspots.py::TestCustomThresholds` |
| Flagged excluded from totals; active/corrected/confirmed counted | **Built** | `hotspots.py _aggregate`; `test_hotspots.py::TestFlaggedReports` + `TestCorrectedConfirmedCounted` |
| Hotspot query errors return 500, not empty list | **Built** | `hotspots.py`; `test_hotspots.py::TestFirestoreError` |
| Clock-skew tolerance (`clock_skew_seconds=10`) | **Built** | `auth.py get_current_user`; `test_rbac.py::TestRevokedOrDisabledUser::test_revoked_token_returns_401` |
| Investigation: both-period counts, category breakdown, daily trend, urgent referrals, flagged count, report list (no `uploader_uid`) | **Built** | `investigate.py`; `test_investigate_decisions.py::TestInvestigateResponse` 6 tests |
| Investigation org-isolated; 404 for other org's pincode | **Built** | `investigate.py _fetch_pincode_org_docs`; `test_investigate_decisions.py::TestInvestigateIsolation` 4 tests |
| Decision: rechecks status at save time; saves snapshot | **Built** | `decisions.py`; `test_investigate_decisions.py::TestDecisionRechecksStatus` |
| Decision: GET returns most recent with stale-data warning | **Built** | `decisions.py`; `test_investigate_decisions.py::TestGetDecision` 3 tests |
| Decision hospital isolation | **Built** | `test_investigate_decisions.py::TestDecisionIsolation` 2 tests |
| `hotspot_decisions` denied in Firestore rules | **Built** | `firestore.rules` explicit `allow read, write: if false` |
| `health_reports`, `health_report_flags`, `health_report_corrections`, `organisations` denied in Firestore rules | **Built** | `firestore.rules` |
| `users/{uid}` create/update blocks `role`, `org_id`, `disabled` | **Built** | `firestore.rules` `noPrivilegedFields` + `affectedKeys().hasAny(...)` |
| Overview tab: reports, cases, active contributors, flagged, pincodes needing review | **Built** | `HospitalAdminPage.jsx OverviewTab` |
| Community Hotspots tab: map (OpenFreeMap/Positron, no CARTO key), status-coloured sized markers, fitBounds, table with Investigate button | **Built** | `HospitalAdminPage.jsx HotspotsTab` |
| Investigation panel: counts, category bars, daily trend chart, urgent referral grid, report table, decision form | **Built** | `HospitalAdminPage.jsx InvestigationPanel` |
| "Needs review" vocabulary; never "outbreak" or "confirmed" | **Built** | Grep across all JSX and Python routes — only "potential emerging trend" used |
| Prototype disclaimer on every Pulse view | **Built** | `HospitalAdminPage.jsx` disclaimer div in HotspotsTab and OverviewTab |
| Outreach Planning tab: rendered, disabled, labelled "Coming soon" | **Built** | `HospitalAdminPage.jsx` tab bar; `cursor: 'not-allowed'` |

### Checked by hand on the running app

| Check | Result |
|---|---|
| Real-server isolation check (`isolation_check.py`) | **17/17 PASS** |
| `firestore.rules` and `firestore.indexes.json` deployed to production project | **Deployed** |
| Live deployment loads after redeploy (before the investigation feature) | **Loads** |
| Hotspot map renders tiles, markers appear coloured by status, fitBounds works | **Working** |
| Hotspot table shows counts, Investigate button opens panel | **Working** |
| Investigation panel loads both-period counts, daily trend, report table | **Working** |
| "Follow up" decision saved after lowering `min_reports` threshold to 3 on the test org | **Saved** |

---

## 7. Leftover / stale code

| Item | Location | Notes |
|---|---|---|
| `HeatmapPage.jsx` | `frontend/src/pages/dashboard/HeatmapPage.jsx` | No longer imported or routed. Used the old `health_official` role and CARTO tiles. Safe to delete. |
| `OFFICIAL_TABS` and `health_official` branch | `DashboardLayout.jsx` lines 50–63, 166–171 | Dead code — `DashboardLayout` is never rendered for `health_official` users. Safe to remove. |
| `health_official` comment references | `checkins.py` docstring, `firestore.rules` comment | In comments only; no code paths execute. |
| `checkins.py` queries `health_reports` by `esi_level` | `checkins.py` line 256 | `esi_level` no longer exists on Pulse-era reports (`urgent_referral` replaced it). The community context will silently return `None` for all Pulse reports. The patient triage feature still works because patient assessments don't go through `health_reports`. |
| `organization_name` / `organization_type` fields | Stripped from report responses by `checkins.py`; also referenced in old `investigate.py` indexes | Old indexes (`health_reports [pincode, organization_name, created_at]`) still in `firestore.indexes.json`. Harmless but can be removed when the old `investigate.py` paths are cleaned up. |
| `README.md` | Repo root | Contains plaintext passwords and a Firebase Web API key in the file body. The key and passwords must be rotated if the repo is ever made public. See section 8. |

---

## 8. Sensitive items in the repository

**`README.md` (repo root)** contains:
- A Firebase Web API key (the `AIzaSy…` value on line 19)
- Plaintext passwords for test accounts
- Email addresses used in development

**Action required before making the repository public:**
1. Rotate the Firebase Web API key in the Firebase Console (the old key will stop working).
2. Change all passwords listed in `README.md`.
3. Rewrite `README.md` to contain only setup instructions — no credentials.
4. Optionally run `git filter-repo` or `BFG Repo Cleaner` to remove the secret from git history.

No secrets appear in `backend/.env` or `frontend/.env` because those files are in `.gitignore`. The `.env.example` files contain only placeholder values.

---

## 9. Known issues

### Not clinically validated
The hotspot thresholds (`min_reports=10`, `min_contributors=2`, `min_increase=30%`, `min_previous=5`) are prototype values. They were not reviewed by a clinician or epidemiologist. "Needs review" means only that the arithmetic threshold was crossed — it has no diagnostic or epidemiological meaning. This disclaimer is shown in the UI on every Pulse view.

### Emergency-keyword detection is English-only and narrow
`triage_engine.py` matches emergency keywords against patient symptom text. The keyword list is in English only. It does not cover transliterated Indian-language input (e.g. "seene mein dard" for chest pain) and may miss emergencies described in uncommon phrasing. The doctor review noted in the codebase covered only the keywords present at that review date.

### Signed-in patients can create `assessments` documents directly via the client SDK
Firestore rules allow any authenticated user to create an `assessments` document as long as `uid == request.auth.uid`. A malicious client could fabricate assessment documents. The backend routes read assessments by `uid` so no cross-user leakage occurs, but fabricated data could inflate community stats returned by `community.py`.

### Community insights in Cure AI is unreliable for Pulse-era reports
`checkins.py` queries `health_reports` by `esi_level` to build the community context injected into Cure AI responses. `esi_level` was replaced by `urgent_referral` in the Pulse build; all new reports omit `esi_level`. The community context therefore returns nothing for any pincode that only has Pulse-era reports. The Cure AI feature continues to work — the community context is optional and skipped silently — but the community insight is effectively disabled.

### Only 10 pincodes have map coordinates
`pincodeCoordinates.json` covers 10 Chennai/Kattankulathur area pincodes. Reports from any other pincode appear in the data table but are invisible on the map (`has_coordinates: false`). The map will not fit to those pincodes. Adding more entries to the JSON file is the only action needed.

### Tests use an in-process fake Firebase (no real integration tests)
All 138 backend tests run against a fake Firestore and fake Auth (`conftest.py`). The fakes implement only the query patterns the routes use. Edge cases involving real Firestore behaviour (eventual consistency, actual transaction semantics, index requirements) are not covered. Use `isolation_check.py` against the real server for integration-level confidence.

### `checkins.py` and `community.py` import `_fetch_docs` / `_aggregate` from the old `hotspots.py`
These internal helpers were written for the old ESI-based query. After the Pulse rewrite, `hotspots.py` exports different helpers (`_fetch_org_reports`, `_aggregate`, `_window_dates`). `checkins.py` does its own inline query rather than importing from `hotspots.py`, which is correct, but the docstring still references the old function names.

### `firestore.indexes.json` contains indexes for dropped fields
Indexes on `esi_level` and `organization_name` are still declared. They are harmless (Firestore builds them on deploy but they are never queried) and can be removed in a cleanup pass once the old `HeatmapPage` and `DashboardLayout` dead code is deleted.

### Bundle size warning
The production JS bundle is ~2.8 MB (minified), primarily due to `maplibre-gl`. Vite's chunk-size warning fires on every build. Code-splitting `HospitalAdminPage.jsx` with a dynamic `import()` would bring the main chunk under 500 kB.
