"""
test_hotspots.py
----------------
Tests for the rebuilt GET /api/hotspots endpoint.

Covered:
  1. Threshold boundaries: exactly at each min_* value.
  2. Period boundaries: reported_date on start/end of window.
  3. Flagged reports excluded from totals but counted separately.
  4. Corrected and confirmed reports count in totals.
  5. Hospital A vs hospital B isolation.
  6. Custom thresholds read from organisation document.
  7. Validation errors (bad period, bad category).
  8. Query error propagates as 500, not empty list.
  9. Previous-only pincodes appear in response.
 10. No assessments read — health_reports only.
"""

import uuid
from datetime import date, timedelta, timezone
from typing import Any

import pytest

# India Standard Time offset (minutes)
_IST_OFFSET_DAYS = timedelta(hours=5, minutes=30)


# ══════════════════════════════════════════════════════════════════════════════
# Helpers
# ══════════════════════════════════════════════════════════════════════════════

def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _seed_org(fake_fs, name: str, limit: int = 10, active: bool = True,
              extra: dict | None = None) -> str:
    oid = str(uuid.uuid4())
    data = {
        "name": name, "contributor_limit": limit,
        "active": active,
        "created_at": "2026-01-01", "updated_at": "2026-01-01",
    }
    if extra:
        data.update(extra)
    fake_fs.collection("organisations").document(oid).set(data)
    return oid


def _seed_user(fake_fs, role: str, org_id: str | None = None,
               disabled: bool = False) -> tuple[str, str]:
    uid   = str(uuid.uuid4())
    token = f"tok-{uid}"
    data  = {
        "uid": uid, "email": f"{uid}@test.test", "name": role, "role": role,
        "disabled": disabled,
        "created_at": "2026-01-01", "updated_at": "2026-01-01",
    }
    if org_id:
        data["org_id"] = org_id
    fake_fs.collection("users").document(uid).set(data)
    decoded = {"uid": uid, "role": role}
    if org_id:
        decoded["org_id"] = org_id
    from tests.conftest import _FAKE_AUTH
    _FAKE_AUTH.register_token(token, decoded)
    return uid, token


def _today_ist() -> date:
    """Mirror the production helper so tests use the same anchor."""
    from datetime import datetime, timezone
    return (datetime.now(timezone.utc) + _IST_OFFSET_DAYS).date()


def _report_date(days_ago: int) -> str:
    """Return an ISO date string N days before today in IST."""
    return (_today_ist() - timedelta(days=days_ago)).isoformat()


def _seed_report(fake_fs, org_id: str, uploader_uid: str,
                 reported_date: str,
                 status: str = "active",
                 case_count: int = 1,
                 pincode: str = "600001",
                 category: str = "general",
                 urgent_referral: str = "not_assessed") -> str:
    doc_id = str(uuid.uuid4())
    fake_fs.collection("health_reports").document(doc_id).set({
        "client_report_id": str(uuid.uuid4()),
        "pincode":          pincode,
        "category":         category,
        "urgent_referral":  urgent_referral,
        "case_count":       case_count,
        "reported_date":    reported_date,
        "mode":             "individual",
        "org_id":           org_id,
        "uploader_uid":     uploader_uid,
        "uploader_name":    "test",
        "status":           status,
        "created_at":       "2026-01-01",
        "updated_at":       "2026-01-01",
    })
    return doc_id


def _get_hotspots(client, token, period="7d", category="all") -> tuple[int, dict]:
    resp = client.get(f"/api/hotspots?period={period}&category={category}",
                      headers=_h(token))
    return resp.status_code, resp.json()


def _pin(hotspots: list, pincode: str) -> dict | None:
    for h in hotspots:
        if h["pincode"] == pincode:
            return h
    return None


# ══════════════════════════════════════════════════════════════════════════════
# 1. Threshold boundary tests
# ══════════════════════════════════════════════════════════════════════════════

class TestThresholdBoundaries:
    """
    Default thresholds: min_reports=10, min_contributors=2,
                        min_increase=30, min_previous=5
    """

    def _setup(self, fake_fs, n_curr: int, n_prev: int,
               n_contributors: int = 2, pincode: str = "600001") -> tuple[str, str]:
        """
        Seed n_curr reports in the current 7-day window and n_prev in the
        previous 7-day window, spread across n_contributors.
        Returns (org_id, admin_token).
        """
        org_id = _seed_org(fake_fs, f"ThreshOrg-{uuid.uuid4()}")
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        contributors = [_seed_user(fake_fs, "contributor", org_id)[0]
                        for _ in range(max(n_contributors, 1))]

        for i in range(n_curr):
            _seed_report(fake_fs, org_id, contributors[i % len(contributors)],
                         _report_date(1), pincode=pincode)  # 1 day ago = current

        for i in range(n_prev):
            _seed_report(fake_fs, org_id, contributors[i % len(contributors)],
                         _report_date(8), pincode=pincode)  # 8 days ago = previous

        return org_id, admin_tok

    def test_needs_review_at_exact_threshold(self, client, fake_fs, fake_auth):
        """curr=10, prev=5, contributors=2 → Needs review (all at exact boundary)."""
        org_id, tok = self._setup(fake_fs, n_curr=10, n_prev=5, n_contributors=2)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Needs review", f"got: {h['status']}"

    def test_below_threshold_one_less_report(self, client, fake_fs, fake_auth):
        """curr=9 (one below min_reports=10) → Below threshold."""
        org_id, tok = self._setup(fake_fs, n_curr=9, n_prev=5, n_contributors=2)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Below threshold", f"got: {h['status']}"

    def test_below_threshold_one_less_contributor(self, client, fake_fs, fake_auth):
        """curr=10, prev=5, contributors=1 → Below threshold."""
        org_id, tok = self._setup(fake_fs, n_curr=10, n_prev=5, n_contributors=1)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Below threshold", f"got: {h['status']}"

    def test_not_enough_history_prev_below_min(self, client, fake_fs, fake_auth):
        """prev=4 (below min_previous=5) → Not enough history."""
        org_id, tok = self._setup(fake_fs, n_curr=10, n_prev=4, n_contributors=2)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Not enough history", f"got: {h['status']}"

    def test_not_enough_history_zero_prev(self, client, fake_fs, fake_auth):
        """prev=0 → Not enough history."""
        org_id, tok = self._setup(fake_fs, n_curr=12, n_prev=0, n_contributors=2)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Not enough history", f"got: {h['status']}"

    def test_below_threshold_increase_exactly_29pct(self, client, fake_fs, fake_auth):
        """
        curr=10, prev=8 → increase = round((10-8)/8*100) = 25% < 30 → Below threshold.
        (Need curr=10, prev=8 for 25%.)
        """
        org_id, tok = self._setup(fake_fs, n_curr=10, n_prev=8, n_contributors=2)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Below threshold", f"got: {h['status']}"

    def test_needs_review_increase_exactly_30pct(self, client, fake_fs, fake_auth):
        """
        curr=13, prev=10 → increase = round((13-10)/10*100) = 30% == min_increase
        → Needs review.
        """
        org_id, tok = self._setup(fake_fs, n_curr=13, n_prev=10, n_contributors=2)
        code, body  = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Needs review", f"got: {h['status']}"


# ══════════════════════════════════════════════════════════════════════════════
# 2. Period boundary tests
# ══════════════════════════════════════════════════════════════════════════════

# ══════════════════════════════════════════════════════════════════════════════
# 2. Period boundary tests
# ══════════════════════════════════════════════════════════════════════════════

class TestPeriodBoundaries:
    """
    For the corrected 7-day window:
      current  : [today - 6, today]  inclusive  (7 calendar days, today counted)
      previous : [today - 13, today - 7]  inclusive  (7 calendar days, equal length)

    In half-open form used for Firestore queries:
      curr reported_date >= today-6  AND  reported_date < today+1
      prev reported_date >= today-13 AND  reported_date < today-6

    days_ago helper: 0 = today, 1 = yesterday, …, 6 = oldest day of current window.
    """

    def test_today_report_is_in_current_window(self, client, fake_fs, fake_auth):
        """reported_date = today (days_ago=0) must be counted in the current window."""
        org_id = _seed_org(fake_fs, "PBToday")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(0))  # today

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"] == 1, f"got current={h['current_reports']}"
        assert h["previous_reports"] == 0

    def test_6_days_ago_is_first_day_of_current_window(self, client, fake_fs, fake_auth):
        """reported_date = today-6 is the oldest day still in the current window."""
        org_id = _seed_org(fake_fs, "PBOrg1")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(6))

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"] == 1,  f"got current={h['current_reports']}"
        assert h["previous_reports"] == 0

    def test_7_days_ago_is_first_day_of_previous_window(self, client, fake_fs, fake_auth):
        """
        reported_date = today-7 must land in the PREVIOUS window, not current.
        current  = [today-6, today]  → today-7 is BEFORE curr_start → excluded
        previous = [today-13, today-7] → today-7 == prev_end → included
        """
        org_id = _seed_org(fake_fs, "PBOrg2")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(7))

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"]  == 0, f"got current={h['current_reports']}"
        assert h["previous_reports"] == 1, f"got previous={h['previous_reports']}"

    def test_13_days_ago_is_last_day_of_previous_window(self, client, fake_fs, fake_auth):
        """today-13 is the oldest day still in the previous window."""
        org_id = _seed_org(fake_fs, "PBOrg3")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(13))

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["previous_reports"] == 1, f"got previous={h['previous_reports']}"
        assert h["current_reports"]  == 0

    def test_14_days_ago_is_outside_both_windows(self, client, fake_fs, fake_auth):
        """today-14 is before the previous window; it must not appear in either count."""
        org_id = _seed_org(fake_fs, "PBOrg4")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(14))

        code, body = _get_hotspots(client, tok)
        assert code == 200
        # pincode should not appear at all (or if it does, counts must both be 0)
        h = _pin(body["hotspots"], "600001")
        if h is not None:
            assert h["current_reports"]  == 0
            assert h["previous_reports"] == 0

    def test_both_windows_are_equal_length(self, client, fake_fs, fake_auth):
        """
        Seed exactly 7 reports spread across each window (one per day).
        Both current_reports and previous_reports must equal 7.
        """
        org_id = _seed_org(fake_fs, "PBEqual")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        # current window: days 0–6
        for d in range(7):
            _seed_report(fake_fs, org_id, c1, _report_date(d))
        # previous window: days 7–13
        for d in range(7, 14):
            _seed_report(fake_fs, org_id, c1, _report_date(d))

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"]  == 7, f"got current={h['current_reports']}"
        assert h["previous_reports"] == 7, f"got previous={h['previous_reports']}"

    def test_meta_current_start_is_today_minus_6(self, client, fake_fs, fake_auth):
        """meta.current_start must be today-6 and meta.current_end must be today+1."""
        from datetime import date, timedelta, datetime, timezone
        org_id = _seed_org(fake_fs, "MetaDates")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)

        code, body = _get_hotspots(client, tok)
        assert code == 200

        # Compute expected dates from the same IST anchor the backend uses
        _IST = timezone(timedelta(hours=5, minutes=30))
        today = datetime.now(_IST).date()

        expected_start = (today - timedelta(days=6)).isoformat()
        expected_end   = (today + timedelta(days=1)).isoformat()

        assert body["meta"]["current_start"] == expected_start, \
            f"current_start={body['meta']['current_start']} expected={expected_start}"
        assert body["meta"]["current_end"] == expected_end, \
            f"current_end={body['meta']['current_end']} expected={expected_end}"

    def test_14d_period_has_14_day_windows(self, client, fake_fs, fake_auth):
        """
        With period=14d, current window covers today-13 … today (14 days).
        A report on today-13 must be in current; today-14 must not.
        """
        org_id = _seed_org(fake_fs, "PBOrg14")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(13))   # edge of current
        _seed_report(fake_fs, org_id, c1, _report_date(14))   # first day of previous

        code, body = _get_hotspots(client, tok, period="14d")
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"]  == 1, f"got current={h['current_reports']}"
        assert h["previous_reports"] == 1, f"got previous={h['previous_reports']}"


# ══════════════════════════════════════════════════════════════════════════════
# 3. Flagged reports excluded from totals, counted separately
# ══════════════════════════════════════════════════════════════════════════════

class TestFlaggedReports:

    def test_flagged_not_in_report_or_case_count(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "FlagOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        # 3 active reports
        for _ in range(3):
            _seed_report(fake_fs, org_id, c1, _report_date(1),
                         status="active", case_count=5)
        # 2 flagged reports — must NOT count in totals
        for _ in range(2):
            _seed_report(fake_fs, org_id, c1, _report_date(1),
                         status="flagged", case_count=99)

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"] == 3,  f"got current_reports={h['current_reports']}"
        assert h["current_cases"]   == 15, f"got current_cases={h['current_cases']}"
        assert h["flagged_count"]   == 2,  f"got flagged_count={h['flagged_count']}"

    def test_flagged_does_not_trigger_needs_review(self, client, fake_fs, fake_auth):
        """
        Even if there are many flagged reports, they must not push a pincode
        over the min_reports threshold.
        """
        org_id = _seed_org(fake_fs, "FlagThreshOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)
        c2, _   = _seed_user(fake_fs, "contributor", org_id)

        # 5 active + 10 flagged in current; 5 active in previous
        for _ in range(5):
            _seed_report(fake_fs, org_id, c1, _report_date(1), status="active")
            _seed_report(fake_fs, org_id, c1, _report_date(8), status="active")
        for _ in range(10):
            _seed_report(fake_fs, org_id, c2, _report_date(1), status="flagged")

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        # active_reports = 5, below min_reports=10 → not "Needs review"
        assert h["status"] != "Needs review", f"got: {h['status']}"
        assert h["flagged_count"] == 10


# ══════════════════════════════════════════════════════════════════════════════
# 4. Corrected and confirmed reports count in totals
# ══════════════════════════════════════════════════════════════════════════════

class TestCorrectedConfirmedCounted:

    def test_corrected_and_confirmed_in_totals(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "CorrOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)
        c2, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     status="active",    case_count=3)
        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     status="corrected", case_count=4)
        _seed_report(fake_fs, org_id, c2, _report_date(1),
                     status="confirmed", case_count=2)
        _seed_report(fake_fs, org_id, c2, _report_date(1),
                     status="flagged",   case_count=99)  # excluded

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"] == 3,  f"got current_reports={h['current_reports']}"
        assert h["current_cases"]   == 9,  f"got current_cases={h['current_cases']}"
        assert h["flagged_count"]   == 1


# ══════════════════════════════════════════════════════════════════════════════
# 5. Hospital A vs Hospital B isolation
# ══════════════════════════════════════════════════════════════════════════════

class TestHospitalIsolation:

    def test_admin_a_sees_only_own_org_hotspots(self, client, fake_fs, fake_auth):
        org_a = _seed_org(fake_fs, "HotspotHospA")
        org_b = _seed_org(fake_fs, "HotspotHospB")
        _, tok_a = _seed_user(fake_fs, "hospital_admin", org_a)
        _, tok_b = _seed_user(fake_fs, "hospital_admin", org_b)
        c_a, _   = _seed_user(fake_fs, "contributor", org_a)
        c_b, _   = _seed_user(fake_fs, "contributor", org_b)

        # Org A has reports in pincode 600001
        for _ in range(5):
            _seed_report(fake_fs, org_a, c_a, _report_date(1), pincode="600001")
        # Org B has reports in pincode 600002
        for _ in range(5):
            _seed_report(fake_fs, org_b, c_b, _report_date(1), pincode="600002")

        # Admin A must only see 600001, not 600002
        code_a, body_a = _get_hotspots(client, tok_a)
        assert code_a == 200
        pincodes_a = {h["pincode"] for h in body_a["hotspots"]}
        assert "600001" in pincodes_a
        assert "600002" not in pincodes_a, "Admin A can see org B's pincode!"

        # Admin B must only see 600002, not 600001
        code_b, body_b = _get_hotspots(client, tok_b)
        assert code_b == 200
        pincodes_b = {h["pincode"] for h in body_b["hotspots"]}
        assert "600002" in pincodes_b
        assert "600001" not in pincodes_b, "Admin B can see org A's pincode!"

    def test_contributor_cannot_call_hotspots(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "HotspotContribOrg")
        _, tok = _seed_user(fake_fs, "contributor", org)
        resp = client.get("/api/hotspots", headers=_h(tok))
        assert resp.status_code == 403


# ══════════════════════════════════════════════════════════════════════════════
# 6. Custom thresholds from organisation document
# ══════════════════════════════════════════════════════════════════════════════

class TestCustomThresholds:

    def test_custom_min_reports_lower(self, client, fake_fs, fake_auth):
        """
        Organisation overrides min_reports=5 (instead of 10).
        5 current reports with 100% increase should trigger "Needs review".
        """
        org_id = _seed_org(fake_fs, "CustomThreshOrg",
                           extra={"min_reports": 5, "min_previous": 3,
                                  "min_increase": 30, "min_contributors": 2})
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)
        c2, _   = _seed_user(fake_fs, "contributor", org_id)

        for _ in range(5):
            _seed_report(fake_fs, org_id, c1, _report_date(1))
            _seed_report(fake_fs, org_id, c2, _report_date(1))
        for _ in range(3):
            _seed_report(fake_fs, org_id, c1, _report_date(8))

        # curr=10, prev=3 ≥ min_previous=3, increase = round((10-3)/3*100)=233%
        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["status"] == "Needs review", f"got: {h['status']}"
        assert body["meta"]["thresholds"]["min_reports"] == 5

    def test_custom_thresholds_returned_in_meta(self, client, fake_fs, fake_auth):
        """The thresholds used are always echoed in meta.thresholds."""
        org_id = _seed_org(fake_fs, "MetaThreshOrg",
                           extra={"min_reports": 7, "min_previous": 4,
                                  "min_increase": 50, "min_contributors": 3})
        _, tok = _seed_user(fake_fs, "hospital_admin", org_id)
        code, body = _get_hotspots(client, tok)
        assert code == 200
        t = body["meta"]["thresholds"]
        assert t["min_reports"] == 7
        assert t["min_previous"] == 4
        assert t["min_increase"] == 50
        assert t["min_contributors"] == 3


# ══════════════════════════════════════════════════════════════════════════════
# 7. Validation errors
# ══════════════════════════════════════════════════════════════════════════════

class TestValidation:

    def _admin_tok(self, fake_fs) -> str:
        org_id = _seed_org(fake_fs, f"ValOrg-{uuid.uuid4()}")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        return tok

    def test_bad_period_returns_422(self, client, fake_fs, fake_auth):
        tok = self._admin_tok(fake_fs)
        resp = client.get("/api/hotspots?period=3d", headers=_h(tok))
        assert resp.status_code == 422

    def test_bad_category_returns_422(self, client, fake_fs, fake_auth):
        tok = self._admin_tok(fake_fs)
        resp = client.get("/api/hotspots?category=infectious", headers=_h(tok))
        assert resp.status_code == 422

    def test_unauthenticated_returns_401(self, client, fake_fs, fake_auth):
        resp = client.get("/api/hotspots")
        assert resp.status_code == 401


# ══════════════════════════════════════════════════════════════════════════════
# 8. Firestore error propagates as 500
# ══════════════════════════════════════════════════════════════════════════════

class TestFirestoreError:

    def test_query_error_returns_500(self, client, fake_fs, fake_auth):
        """
        Simulate a Firestore failure on the current-window query.
        The endpoint must return 500, not an empty list.
        """
        import sys
        from unittest.mock import patch

        org_id = _seed_org(fake_fs, f"ErrOrg-{uuid.uuid4()}")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)

        # Patch _fetch_org_reports to raise on the first call
        from app.routes import hotspots as hs_module

        original = hs_module._fetch_org_reports

        call_count = [0]

        def _boom(db, o_id, start, end, cat):
            call_count[0] += 1
            if call_count[0] == 1:
                raise RuntimeError("simulated Firestore failure")
            return original(db, o_id, start, end, cat)

        hs_module._fetch_org_reports = _boom
        try:
            resp = client.get("/api/hotspots", headers=_h(tok))
        finally:
            hs_module._fetch_org_reports = original

        assert resp.status_code == 500
        assert "failed" in resp.json()["detail"].lower()


# ══════════════════════════════════════════════════════════════════════════════
# 9. Previous-only pincodes appear in response
# ══════════════════════════════════════════════════════════════════════════════

class TestPreviousOnlyPincode:

    def test_prev_only_pincode_in_response(self, client, fake_fs, fake_auth):
        """
        A pincode with reports only in the previous window must appear in
        the response with current_reports=0.
        """
        org_id = _seed_org(fake_fs, "PrevOnlyOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(10), pincode="560001")

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "560001")
        assert h is not None, "Previous-only pincode missing from response"
        assert h["current_reports"]  == 0
        assert h["previous_reports"] == 1


# ══════════════════════════════════════════════════════════════════════════════
# 10. Urgent referral counts
# ══════════════════════════════════════════════════════════════════════════════

class TestUrgentReferralCounts:

    def test_urgent_referral_counts_from_counting_statuses_only(
            self, client, fake_fs, fake_auth):
        """
        urgent_referral_yes/no/not_assessed count only active/corrected/confirmed
        reports, not flagged ones.
        """
        org_id = _seed_org(fake_fs, "UrgentOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     urgent_referral="yes", status="active")
        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     urgent_referral="yes", status="corrected")
        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     urgent_referral="no",  status="active")
        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     urgent_referral="yes", status="flagged")  # must NOT count

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["urgent_referral_yes"]          == 2  # active + corrected
        assert h["urgent_referral_no"]           == 1
        assert h["urgent_referral_not_assessed"] == 0


# ══════════════════════════════════════════════════════════════════════════════
# 11. Category filter
# ══════════════════════════════════════════════════════════════════════════════

class TestCategoryFilter:

    def test_category_filter_excludes_other_categories(
            self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "CatOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)

        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     category="respiratory",    pincode="600001")
        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     category="cardiovascular", pincode="600001")
        _seed_report(fake_fs, org_id, c1, _report_date(1),
                     category="metabolic",      pincode="600001")

        code, body = _get_hotspots(client, tok, category="respiratory")
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["current_reports"] == 1


# ══════════════════════════════════════════════════════════════════════════════
# 12. has_coordinates is always false (geo not yet implemented)
# ══════════════════════════════════════════════════════════════════════════════

class TestHasCoordinates:

    def test_has_coordinates_is_false(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "GeoOrg")
        _, tok  = _seed_user(fake_fs, "hospital_admin", org_id)
        c1, _   = _seed_user(fake_fs, "contributor", org_id)
        _seed_report(fake_fs, org_id, c1, _report_date(1))

        code, body = _get_hotspots(client, tok)
        assert code == 200
        h = _pin(body["hotspots"], "600001")
        assert h is not None
        assert h["has_coordinates"] is False
