"""
test_investigate_decisions.py
------------------------------
Tests for GET /api/hotspots/{pincode}/investigate
and POST/GET /api/hotspots/{pincode}/decision.

Covered:
  1. Hospital A vs B isolation — investigate and decisions are org-scoped.
  2. Other roles (contributor, platform_admin) are blocked.
  3. Invalid decisions (bad decision value, bad period, bad category).
  4. Decision saves the rechecked status, not whatever the client sent.
  5. GET /decision returns 404 when none exists.
  6. GET /decision returns most recent when multiple exist.
  7. investigate returns 404 when pincode has no data for this org.
  8. investigate returns both-period counts, category breakdown, daily trend,
     urgent referral counts, flagged count, report list.
  9. Flagged reports appear in the report list but not in counting totals.
 10. Disabled user gets 401.
"""

import uuid
from datetime import datetime, timedelta, timezone

import pytest

NOW = datetime.now(timezone.utc)
_IST = timezone(timedelta(hours=5, minutes=30))


# ══════════════════════════════════════════════════════════════════════════════
# Helpers
# ══════════════════════════════════════════════════════════════════════════════

def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _seed_org(fake_fs, name: str, limit: int = 10, active: bool = True) -> str:
    oid = str(uuid.uuid4())
    fake_fs.collection("organisations").document(oid).set({
        "name": name, "contributor_limit": limit,
        "active": active, "created_at": "2026-01-01", "updated_at": "2026-01-01",
    })
    return oid


def _seed_user(fake_fs, role: str, org_id: str | None = None,
               disabled: bool = False) -> tuple[str, str]:
    uid   = str(uuid.uuid4())
    token = f"tok-{uid}"
    data  = {
        "uid": uid, "email": f"{uid}@test.test", "name": role, "role": role,
        "disabled": disabled, "created_at": "2026-01-01", "updated_at": "2026-01-01",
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


def _today_ist() -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).date().isoformat()


def _report_date(days_ago: int) -> str:
    from datetime import date
    today = (datetime.now(timezone.utc) + timedelta(hours=5, minutes=30)).date()
    return (today - timedelta(days=days_ago)).isoformat()


def _seed_report(fake_fs, org_id: str, uploader_uid: str,
                 reported_date: str,
                 report_status: str = "active",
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
        "status":           report_status,
        "created_at":       "2026-01-01",
        "updated_at":       "2026-01-01",
    })
    return doc_id


def _decision_body(**kwargs) -> dict:
    base = {"decision": "Follow up", "period": "7d", "category": "all", "note": ""}
    base.update(kwargs)
    return base


# ══════════════════════════════════════════════════════════════════════════════
# 1. Hospital isolation — investigate
# ══════════════════════════════════════════════════════════════════════════════

class TestInvestigateIsolation:

    def test_admin_a_cannot_investigate_org_b_pincode(
            self, client, fake_fs, fake_auth):
        """
        GET /api/hotspots/{pincode}/investigate for a pincode that only has
        org B data must return 404 when called by org A's admin.
        """
        org_a = _seed_org(fake_fs, "InvIsoA")
        org_b = _seed_org(fake_fs, "InvIsoB")
        _, tok_a = _seed_user(fake_fs, "hospital_admin", org_a)
        uid_b, _ = _seed_user(fake_fs, "contributor", org_b)

        for _ in range(3):
            _seed_report(fake_fs, org_b, uid_b, _report_date(1))

        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok_a))
        assert resp.status_code == 404

    def test_admin_a_sees_own_org_data(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvOwnOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        uid, _ = _seed_user(fake_fs, "contributor", org)

        _seed_report(fake_fs, org, uid, _report_date(1), case_count=5)
        _seed_report(fake_fs, org, uid, _report_date(8), case_count=3)

        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 200
        body = resp.json()
        assert body["org_id"] == org
        assert body["current_reports"] == 1
        assert body["current_cases"]   == 5
        assert body["previous_reports"] == 1

    def test_investigate_returns_404_for_unknown_pincode(
            self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvNoPin")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)

        resp = client.get("/api/hotspots/999999/investigate", headers=_h(tok))
        assert resp.status_code == 404

    def test_investigate_uploader_uid_not_in_response(
            self, client, fake_fs, fake_auth):
        """uploader_uid must never appear in the report list."""
        org = _seed_org(fake_fs, "InvNoUID")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        uid, _ = _seed_user(fake_fs, "contributor", org)
        _seed_report(fake_fs, org, uid, _report_date(1))

        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 200
        for r in resp.json()["reports"]:
            assert "uploader_uid"  not in r
            assert "uploader_name" not in r
            assert "client_report_id" not in r


# ══════════════════════════════════════════════════════════════════════════════
# 2. Other roles blocked from investigate
# ══════════════════════════════════════════════════════════════════════════════

class TestInvestigateRoles:

    def test_contributor_cannot_investigate(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvRoleOrg1")
        _, tok = _seed_user(fake_fs, "contributor", org)
        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 403

    def test_platform_admin_cannot_investigate(self, client, fake_fs, fake_auth):
        uid = str(uuid.uuid4())
        token = f"pa-{uid}"
        from tests.conftest import _FAKE_AUTH
        _FAKE_AUTH.register_token(token, {"uid": uid, "role": "platform_admin"})
        fake_fs.collection("users").document(uid).set({
            "uid": uid, "role": "platform_admin",
            "disabled": False, "created_at": "2026-01-01", "updated_at": "2026-01-01",
        })
        resp = client.get("/api/hotspots/600001/investigate", headers=_h(token))
        assert resp.status_code == 403

    def test_unauthenticated_cannot_investigate(self, client, fake_fs, fake_auth):
        resp = client.get("/api/hotspots/600001/investigate")
        assert resp.status_code == 401

    def test_disabled_admin_gets_401(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvDisabledOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org, disabled=True)
        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 401


# ══════════════════════════════════════════════════════════════════════════════
# 3. Investigate response fields
# ══════════════════════════════════════════════════════════════════════════════

class TestInvestigateResponse:

    def test_flagged_in_list_but_not_in_counts(self, client, fake_fs, fake_auth):
        """Flagged reports appear in the report list but not in counting totals."""
        org = _seed_org(fake_fs, "InvFlagOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        uid, _ = _seed_user(fake_fs, "contributor", org)

        _seed_report(fake_fs, org, uid, _report_date(1), report_status="active",  case_count=3)
        _seed_report(fake_fs, org, uid, _report_date(2), report_status="flagged", case_count=99)

        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 200
        body = resp.json()
        assert body["current_reports"] == 1,  f"got {body['current_reports']}"
        assert body["current_cases"]   == 3,  f"got {body['current_cases']}"
        assert body["flagged_count"]   == 1,  f"got {body['flagged_count']}"
        # Both reports appear in the list
        assert len(body["reports"]) == 2

    def test_urgent_referral_counts(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvUrgOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        uid, _ = _seed_user(fake_fs, "contributor", org)

        _seed_report(fake_fs, org, uid, _report_date(1), urgent_referral="yes")
        _seed_report(fake_fs, org, uid, _report_date(1), urgent_referral="yes")
        _seed_report(fake_fs, org, uid, _report_date(1), urgent_referral="no")
        _seed_report(fake_fs, org, uid, _report_date(1), urgent_referral="not_assessed")
        _seed_report(fake_fs, org, uid, _report_date(1), urgent_referral="yes",
                     report_status="flagged")  # flagged — must NOT count

        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 200
        ur = resp.json()["urgent_referral"]
        assert ur["yes"]          == 2
        assert ur["no"]           == 1
        assert ur["not_assessed"] == 1

    def test_category_breakdown_sums_cases_not_reports(
            self, client, fake_fs, fake_auth):
        """category_breakdown sums case_count, not report count."""
        org = _seed_org(fake_fs, "InvCatOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        uid, _ = _seed_user(fake_fs, "contributor", org)

        _seed_report(fake_fs, org, uid, _report_date(1), category="respiratory", case_count=7)
        _seed_report(fake_fs, org, uid, _report_date(2), category="metabolic",   case_count=3)

        resp = client.get("/api/hotspots/600001/investigate", headers=_h(tok))
        assert resp.status_code == 200
        cb = resp.json()["category_breakdown"]
        assert cb["respiratory"] == 7
        assert cb["metabolic"]   == 3
        assert cb["general"]     == 0

    def test_daily_trend_covers_full_window(self, client, fake_fs, fake_auth):
        """daily_trend must have exactly `days` entries for a 7d period."""
        org = _seed_org(fake_fs, "InvDailyOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        uid, _ = _seed_user(fake_fs, "contributor", org)

        _seed_report(fake_fs, org, uid, _report_date(1))

        resp = client.get("/api/hotspots/600001/investigate?period=7d", headers=_h(tok))
        assert resp.status_code == 200
        trend = resp.json()["daily_trend"]
        assert len(trend) == 7, f"expected 7 days, got {len(trend)}"
        # Each entry has a date and reports key
        for entry in trend:
            assert "date" in entry
            assert "reports" in entry

    def test_validation_bad_period(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvBadPeriod")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.get("/api/hotspots/600001/investigate?period=99d", headers=_h(tok))
        assert resp.status_code == 422

    def test_validation_bad_category(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "InvBadCat")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.get("/api/hotspots/600001/investigate?category=infectious",
                          headers=_h(tok))
        assert resp.status_code == 422


# ══════════════════════════════════════════════════════════════════════════════
# 4. Decision hospital isolation
# ══════════════════════════════════════════════════════════════════════════════

class TestDecisionIsolation:

    def test_admin_a_cannot_read_admin_b_decision(
            self, client, fake_fs, fake_auth):
        org_a = _seed_org(fake_fs, "DecIsoA")
        org_b = _seed_org(fake_fs, "DecIsoB")
        uid_a, tok_a = _seed_user(fake_fs, "hospital_admin", org_a)
        uid_b, tok_b = _seed_user(fake_fs, "hospital_admin", org_b)

        # Seed org_b's data and post a decision as admin_b
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)
        for _ in range(12):
            _seed_report(fake_fs, org_b, contrib_b, _report_date(1))
        for _ in range(6):
            _seed_report(fake_fs, org_b, contrib_b, _report_date(8))

        post_resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(),
            headers=_h(tok_b),
        )
        assert post_resp.status_code == 201

        # Admin A should get 404 (no decision for their org)
        get_resp = client.get("/api/hotspots/600001/decision", headers=_h(tok_a))
        assert get_resp.status_code == 404

    def test_decision_stores_org_id_from_token(
            self, client, fake_fs, fake_auth):
        """The org_id in the saved decision must come from the token, not the body."""
        org = _seed_org(fake_fs, "DecOrgStore")
        uid, tok = _seed_user(fake_fs, "hospital_admin", org)
        contrib, _ = _seed_user(fake_fs, "contributor", org)
        for _ in range(3):
            _seed_report(fake_fs, org, contrib, _report_date(1))

        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(),
            headers=_h(tok),
        )
        assert resp.status_code == 201
        assert resp.json()["org_id"] == org


# ══════════════════════════════════════════════════════════════════════════════
# 5. Invalid decision values
# ══════════════════════════════════════════════════════════════════════════════

class TestInvalidDecisions:

    def test_bad_decision_value_rejected(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecBadVal")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(decision="Approve"),  # not in VALID_DECISIONS
            headers=_h(tok),
        )
        assert resp.status_code == 422

    def test_bad_period_rejected(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecBadPeriod")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(period="1d"),
            headers=_h(tok),
        )
        assert resp.status_code == 422

    def test_bad_category_rejected(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecBadCat")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(category="infectious"),
            headers=_h(tok),
        )
        assert resp.status_code == 422

    def test_note_max_length_enforced(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecLongNote")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(note="x" * 1001),
            headers=_h(tok),
        )
        assert resp.status_code == 422


# ══════════════════════════════════════════════════════════════════════════════
# 6. Other roles blocked from decisions
# ══════════════════════════════════════════════════════════════════════════════

class TestDecisionRoles:

    def test_contributor_cannot_post_decision(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecRoleOrg1")
        _, tok = _seed_user(fake_fs, "contributor", org)
        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(),
            headers=_h(tok),
        )
        assert resp.status_code == 403

    def test_contributor_cannot_get_decision(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecRoleOrg2")
        _, tok = _seed_user(fake_fs, "contributor", org)
        resp = client.get("/api/hotspots/600001/decision", headers=_h(tok))
        assert resp.status_code == 403

    def test_unauthenticated_cannot_post_decision(self, client, fake_fs, fake_auth):
        resp = client.post("/api/hotspots/600001/decision", json=_decision_body())
        assert resp.status_code == 401


# ══════════════════════════════════════════════════════════════════════════════
# 7. Decision rechecks status
# ══════════════════════════════════════════════════════════════════════════════

class TestDecisionRechecksStatus:

    def test_saved_status_reflects_actual_data(self, client, fake_fs, fake_auth):
        """
        Even if the UI loaded when the pincode was "Needs review", the backend
        rechecks and stores the status at the moment of the POST, which may
        differ.  Here we post a "Follow up" decision for a pincode with only
        3 reports — the backend should store "Below threshold" (not "Needs review")
        as status_at_decision.
        """
        org = _seed_org(fake_fs, "DecRecheckOrg")
        uid, tok = _seed_user(fake_fs, "hospital_admin", org)
        contrib, _ = _seed_user(fake_fs, "contributor", org)

        # Only 3 reports — below min_reports=10, so status is "Below threshold"
        for _ in range(3):
            _seed_report(fake_fs, org, contrib, _report_date(1))

        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(decision="Follow up"),
            headers=_h(tok),
        )
        assert resp.status_code == 201
        # Backend rechecked — status must be "Below threshold" not "Needs review"
        assert resp.json()["status_at_decision"] != "Needs review"

    def test_dismissed_decision_accepted(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecDismissOrg")
        uid, tok = _seed_user(fake_fs, "hospital_admin", org)
        contrib, _ = _seed_user(fake_fs, "contributor", org)
        for _ in range(3):
            _seed_report(fake_fs, org, contrib, _report_date(1))

        resp = client.post(
            "/api/hotspots/600001/decision",
            json=_decision_body(decision="Dismissed", note="Reviewed and dismissed"),
            headers=_h(tok),
        )
        assert resp.status_code == 201
        assert resp.json()["decision"] == "Dismissed"


# ══════════════════════════════════════════════════════════════════════════════
# 8. GET decision — 404 when none, most recent when many
# ══════════════════════════════════════════════════════════════════════════════

class TestGetDecision:

    def test_get_decision_404_when_none(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DecGetNone")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.get("/api/hotspots/600001/decision", headers=_h(tok))
        assert resp.status_code == 404

    def test_get_decision_returns_most_recent(self, client, fake_fs, fake_auth):
        """When two decisions exist, GET returns the most recently decided one."""
        org = _seed_org(fake_fs, "DecGetRecent")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        contrib, _ = _seed_user(fake_fs, "contributor", org)
        for _ in range(3):
            _seed_report(fake_fs, org, contrib, _report_date(1))

        # Seed two decision documents directly with different decided_at
        from datetime import datetime, timezone, timedelta
        early = datetime.now(timezone.utc) - timedelta(days=2)
        late  = datetime.now(timezone.utc) - timedelta(seconds=1)

        fake_fs.collection("hotspot_decisions").document(str(uuid.uuid4())).set({
            "pincode": "600001", "org_id": org,
            "decision": "Dismissed", "note": "old",
            "decided_by_uid": "x", "decided_at": early,
            "period": "7d", "category": "all",
            "status_at_decision": "Below threshold",
            "snapshot": {"current_reports": 2, "current_cases": 2,
                         "previous_reports": 0, "previous_cases": 0},
        })
        fake_fs.collection("hotspot_decisions").document(str(uuid.uuid4())).set({
            "pincode": "600001", "org_id": org,
            "decision": "Follow up", "note": "newer",
            "decided_by_uid": "x", "decided_at": late,
            "period": "7d", "category": "all",
            "status_at_decision": "Below threshold",
            "snapshot": {"current_reports": 3, "current_cases": 3,
                         "previous_reports": 0, "previous_cases": 0},
        })

        resp = client.get("/api/hotspots/600001/decision", headers=_h(tok))
        assert resp.status_code == 200
        assert resp.json()["decision"] == "Follow up"
        assert resp.json()["note"]     == "newer"

    def test_get_decision_includes_warning(self, client, fake_fs, fake_auth):
        """The response must include the stale-data warning."""
        org = _seed_org(fake_fs, "DecWarnOrg")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        contrib, _ = _seed_user(fake_fs, "contributor", org)
        for _ in range(3):
            _seed_report(fake_fs, org, contrib, _report_date(1))

        client.post("/api/hotspots/600001/decision",
                    json=_decision_body(), headers=_h(tok))

        resp = client.get("/api/hotspots/600001/decision", headers=_h(tok))
        assert resp.status_code == 200
        assert "warning" in resp.json()
        assert len(resp.json()["warning"]) > 0
