"""
test_reports_corrections.py
----------------------------
Tests for:
  1. org-aware dependency on report submit/list (get_org_user, 401 on disabled user/org)
  3. org isolation on corrections: hospital A cannot flag hospital B's reports;
     contributor can only respond to their own org's flags;
     another hospital's report returns 404 not 403
  4. idempotency is scoped to (client_report_id, uploader_uid, org_id) —
     the same client_report_id submitted by a different user or different org
     creates a new document, not an idempotent match
"""

import uuid
from datetime import datetime, timezone

import pytest

NOW = datetime.now(timezone.utc)


# ══════════════════════════════════════════════════════════════════════════════
# Helpers (mirrors test_rbac.py helpers — kept local to avoid cross-file deps)
# ══════════════════════════════════════════════════════════════════════════════

def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _seed_org(fake_fs, name: str, limit: int = 10, active: bool = True) -> str:
    org_id = str(uuid.uuid4())
    fake_fs.collection("organisations").document(org_id).set({
        "name": name, "contributor_limit": limit,
        "active": active, "created_at": NOW, "updated_at": NOW,
    })
    return org_id


def _seed_user(fake_fs, role: str, org_id: str | None = None,
               disabled: bool = False) -> tuple[str, str]:
    uid   = str(uuid.uuid4())
    token = f"tok-{uid}"
    data  = {
        "uid": uid, "email": f"{uid}@test.test",
        "name": role, "role": role,
        "disabled": disabled, "created_at": NOW, "updated_at": NOW,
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


def _seed_report(fake_fs, org_id: str, uploader_uid: str,
                 client_report_id: str | None = None,
                 report_status: str = "active") -> str:
    """Insert a health_report directly into fake Firestore."""
    doc_id = str(uuid.uuid4())
    fake_fs.collection("health_reports").document(doc_id).set({
        "client_report_id": client_report_id or str(uuid.uuid4()),
        "pincode":          "600001",
        "category":         "general",
        "urgent_referral":  "not_assessed",
        "case_count":       1,
        "reported_date":    "2026-12-29",
        "mode":             "individual",
        "org_id":           org_id,
        "uploader_uid":     uploader_uid,
        "uploader_name":    "test",
        "status":           report_status,
        "created_at":       NOW,
        "updated_at":       NOW,
    })
    return doc_id


def _valid_report_body(client_id: str | None = None) -> dict:
    return {
        "client_report_id": client_id or str(uuid.uuid4()),
        "pincode":          "600001",
        "category":         "general",
        "urgent_referral":  "not_assessed",
        "case_count":       1,
        "reported_date":    "2026-12-29",
        "mode":             "individual",
    }


# ══════════════════════════════════════════════════════════════════════════════
# 1. org-aware dependency on reports
# ══════════════════════════════════════════════════════════════════════════════

class TestReportOrgAwareDependency:
    """
    POST/GET /api/reports use get_org_user("contributor").
    Disabled contributor → 401. Inactive org → 401.
    """

    def test_active_contributor_can_submit(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "Active Org")
        _, tok = _seed_user(fake_fs, "contributor", org_id)
        resp = client.post("/api/reports", json=_valid_report_body(), headers=_h(tok))
        assert resp.status_code == 201, resp.json()

    def test_disabled_contributor_gets_401_on_submit(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "DisableSubmitOrg")
        _, tok = _seed_user(fake_fs, "contributor", org_id, disabled=True)
        resp = client.post("/api/reports", json=_valid_report_body(), headers=_h(tok))
        assert resp.status_code == 401, resp.json()

    def test_disabled_contributor_gets_401_on_list(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "DisableListOrg")
        _, tok = _seed_user(fake_fs, "contributor", org_id, disabled=True)
        resp = client.get("/api/reports", headers=_h(tok))
        assert resp.status_code == 401, resp.json()

    def test_inactive_org_gets_401_on_submit(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "InactiveOrgSubmit", active=False)
        _, tok = _seed_user(fake_fs, "contributor", org_id)
        resp = client.post("/api/reports", json=_valid_report_body(), headers=_h(tok))
        assert resp.status_code == 401, resp.json()

    def test_org_id_stored_on_report(self, client, fake_fs, fake_auth):
        """The org_id from the token is persisted on the report document."""
        org_id = _seed_org(fake_fs, "OrgIdStoredOrg")
        _, tok = _seed_user(fake_fs, "contributor", org_id)
        body = _valid_report_body()
        resp = client.post("/api/reports", json=body, headers=_h(tok))
        assert resp.status_code == 201
        assert resp.json()["org_id"] == org_id

    def test_contributor_list_scoped_to_own_reports(self, client, fake_fs, fake_auth):
        """GET /api/reports returns only the calling contributor's own reports."""
        org_id = _seed_org(fake_fs, "ListScopeOrg")
        uid_a, tok_a = _seed_user(fake_fs, "contributor", org_id)
        uid_b, tok_b = _seed_user(fake_fs, "contributor", org_id)

        # Seed one report for each contributor directly.
        doc_a = _seed_report(fake_fs, org_id, uid_a)
        doc_b = _seed_report(fake_fs, org_id, uid_b)

        resp_a = client.get("/api/reports", headers=_h(tok_a))
        resp_b = client.get("/api/reports", headers=_h(tok_b))

        assert resp_a.status_code == 200
        assert resp_b.status_code == 200

        ids_a = {r["id"] for r in resp_a.json()["reports"]}
        ids_b = {r["id"] for r in resp_b.json()["reports"]}

        assert doc_a in ids_a and doc_b not in ids_a
        assert doc_b in ids_b and doc_a not in ids_b

    def test_urgent_referral_field_stored_and_returned(self, client, fake_fs, fake_auth):
        """urgent_referral replaces esi_level and must round-trip correctly."""
        org_id = _seed_org(fake_fs, "UrgentReferralOrg")
        _, tok = _seed_user(fake_fs, "contributor", org_id)
        body = _valid_report_body()
        body["urgent_referral"] = "yes"
        resp = client.post("/api/reports", json=body, headers=_h(tok))
        assert resp.status_code == 201
        assert resp.json()["urgent_referral"] == "yes"
        # esi_level must NOT appear in the response
        assert "esi_level" not in resp.json()

    def test_invalid_urgent_referral_rejected(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "BadUrgentOrg")
        _, tok = _seed_user(fake_fs, "contributor", org_id)
        body = _valid_report_body()
        body["urgent_referral"] = "maybe"
        resp = client.post("/api/reports", json=body, headers=_h(tok))
        assert resp.status_code == 422

    def test_hospital_admin_can_list_org_reports(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "AdminListOrg")
        uid_c, tok_c = _seed_user(fake_fs, "contributor", org_id)
        _, tok_a     = _seed_user(fake_fs, "hospital_admin", org_id)
        _seed_report(fake_fs, org_id, uid_c)

        resp = client.get("/api/reports/org", headers=_h(tok_a))
        assert resp.status_code == 200, resp.json()
        assert resp.json()["count"] >= 1
        assert resp.json()["org_id"] == org_id

    def test_hospital_admin_cannot_see_other_org_reports(self, client, fake_fs, fake_auth):
        org_a = _seed_org(fake_fs, "AdminOrgA")
        org_b = _seed_org(fake_fs, "AdminOrgB")
        uid_b, _    = _seed_user(fake_fs, "contributor", org_b)
        _, tok_a_admin = _seed_user(fake_fs, "hospital_admin", org_a)
        # Report belongs to org_b
        _seed_report(fake_fs, org_b, uid_b)

        resp = client.get("/api/reports/org", headers=_h(tok_a_admin))
        assert resp.status_code == 200
        assert resp.json()["count"] == 0   # org_b report not visible to org_a admin


# ══════════════════════════════════════════════════════════════════════════════
# 3. Org isolation on corrections
# ══════════════════════════════════════════════════════════════════════════════

class TestCorrectionsOrgIsolation:
    """
    /flag: hospital_admin can only flag reports in their own org.
    /respond: contributor can only respond to flags on their own report in own org.
    Cross-org attempts → 404 (not 403) to avoid leaking existence.
    """

    def test_admin_can_flag_own_org_report(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "FlagOwnOrg")
        uid_c, _ = _seed_user(fake_fs, "contributor", org_id)
        _, tok_a = _seed_user(fake_fs, "hospital_admin", org_id)
        report_id = _seed_report(fake_fs, org_id, uid_c)

        resp = client.post("/api/corrections/flag", headers=_h(tok_a), json={
            "report_id": report_id,
            "reason":    "data_quality",
            "message":   "Please verify case count.",
        })
        assert resp.status_code == 201, resp.json()
        assert resp.json()["status"] == "flagged"

    def test_admin_cannot_flag_other_org_report(self, client, fake_fs, fake_auth):
        """Hospital A's admin gets 404 when trying to flag Hospital B's report."""
        org_a = _seed_org(fake_fs, "FlagIsoA")
        org_b = _seed_org(fake_fs, "FlagIsoB")
        uid_b, _   = _seed_user(fake_fs, "contributor", org_b)
        _, tok_a   = _seed_user(fake_fs, "hospital_admin", org_a)
        report_b   = _seed_report(fake_fs, org_b, uid_b)

        resp = client.post("/api/corrections/flag", headers=_h(tok_a), json={
            "report_id": report_b,
            "reason":    "data_quality",
            "message":   "Trying to flag another org's report.",
        })
        assert resp.status_code == 404

    def test_contributor_can_respond_to_own_flag(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "RespondOwnOrg")
        uid_c, tok_c = _seed_user(fake_fs, "contributor", org_id)
        _, tok_a     = _seed_user(fake_fs, "hospital_admin", org_id)

        # Admin flags a report
        report_id = _seed_report(fake_fs, org_id, uid_c, report_status="flagged")
        # Seed a flag doc so /respond can find it
        fake_fs.collection("health_report_flags").document(str(uuid.uuid4())).set({
            "report_id": report_id, "flagged_by_uid": "admin",
            "org_id": org_id, "reason": "check", "message": "verify",
            "created_at": NOW,
        })

        resp = client.post("/api/corrections/respond", headers=_h(tok_c), json={
            "report_id": report_id,
            "response":  "confirmed",
        })
        assert resp.status_code == 200, resp.json()

    def test_contributor_cannot_respond_to_other_users_flag(self, client, fake_fs, fake_auth):
        """Contributor B cannot respond to a flag on contributor A's report."""
        org_id = _seed_org(fake_fs, "RespondOtherUser")
        uid_a, _     = _seed_user(fake_fs, "contributor", org_id)
        uid_b, tok_b = _seed_user(fake_fs, "contributor", org_id)
        # Report belongs to uid_a, not uid_b
        report_id = _seed_report(fake_fs, org_id, uid_a, report_status="flagged")

        resp = client.post("/api/corrections/respond", headers=_h(tok_b), json={
            "report_id": report_id,
            "response":  "confirmed",
        })
        assert resp.status_code == 403

    def test_disabled_admin_cannot_flag(self, client, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "DisabledAdminFlagOrg")
        uid_c, _    = _seed_user(fake_fs, "contributor", org_id)
        _, tok_a    = _seed_user(fake_fs, "hospital_admin", org_id, disabled=True)
        report_id   = _seed_report(fake_fs, org_id, uid_c)

        resp = client.post("/api/corrections/flag", headers=_h(tok_a), json={
            "report_id": report_id, "reason": "x", "message": "y",
        })
        assert resp.status_code == 401


# ══════════════════════════════════════════════════════════════════════════════
# 4. Idempotency scoped to (client_report_id, uploader_uid, org_id)
# ══════════════════════════════════════════════════════════════════════════════

class TestIdempotencyOrgScope:
    """
    The same client_report_id submitted by a different user or a different org
    must create a new document — not return an idempotent match.
    Same (client_report_id, uploader_uid, org_id) → idempotent 200.
    """

    def test_same_user_same_org_idempotent(self, client, fake_fs, fake_auth):
        """Exact triple match → HTTP 200 (idempotent, no duplicate)."""
        org_id = _seed_org(fake_fs, "IdempotentOrg1")
        _, tok = _seed_user(fake_fs, "contributor", org_id)
        cid = str(uuid.uuid4())

        r1 = client.post("/api/reports", json=_valid_report_body(cid), headers=_h(tok))
        r2 = client.post("/api/reports", json=_valid_report_body(cid), headers=_h(tok))

        assert r1.status_code == 201
        assert r2.status_code == 200
        assert r1.json()["id"] == r2.json()["id"]

    def test_different_user_same_org_not_idempotent(self, client, fake_fs, fake_auth):
        """Same client_report_id but different uploader_uid → new document (201)."""
        org_id = _seed_org(fake_fs, "IdempotentOrg2")
        _, tok_a = _seed_user(fake_fs, "contributor", org_id)
        _, tok_b = _seed_user(fake_fs, "contributor", org_id)
        cid = str(uuid.uuid4())

        r1 = client.post("/api/reports", json=_valid_report_body(cid), headers=_h(tok_a))
        r2 = client.post("/api/reports", json=_valid_report_body(cid), headers=_h(tok_b))

        assert r1.status_code == 201
        assert r2.status_code == 201
        assert r1.json()["id"] != r2.json()["id"]

    def test_same_client_id_different_org_not_idempotent(self, client, fake_fs, fake_auth):
        """Same client_report_id but different org_id → new document (201)."""
        org_a = _seed_org(fake_fs, "IdempotentOrgA")
        org_b = _seed_org(fake_fs, "IdempotentOrgB")
        # Use the same email suffix but different tokens
        _, tok_a = _seed_user(fake_fs, "contributor", org_a)
        _, tok_b = _seed_user(fake_fs, "contributor", org_b)
        cid = str(uuid.uuid4())

        r1 = client.post("/api/reports", json=_valid_report_body(cid), headers=_h(tok_a))
        r2 = client.post("/api/reports", json=_valid_report_body(cid), headers=_h(tok_b))

        assert r1.status_code == 201
        assert r2.status_code == 201
        assert r1.json()["id"] != r2.json()["id"]
        assert r1.json()["org_id"] == org_a
        assert r2.json()["org_id"] == org_b
