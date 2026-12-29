"""
test_isolation.py
-----------------
Exhaustive org-isolation tests.

Attack surface covered:
  A. Hospital A admin reads/flags/lists Hospital B's reports and contributors.
  B. Contributor A reads or responds to Contributor B's reports/flags (same org).
  C. Contributor A reaches across orgs — submits as, reads as, responds as B's org.
  D. platform_admin cannot read report contents via /api/reports or /api/reports/org.
  E. ID-substitution attacks: putting a foreign report_id in a flag/respond body.
  F. Query-param injection: ?org_id= override on report listing endpoints.
  G. Contributor limit enforcement prevents an admin from setting org_id in body.

Every test is self-contained and uses fake Firestore / fake Auth — no network.
"""

import uuid
from datetime import datetime, timezone

import pytest

NOW = datetime.now(timezone.utc)


# ══════════════════════════════════════════════════════════════════════════════
# Local helpers (identical shape to test_reports_corrections.py)
# ══════════════════════════════════════════════════════════════════════════════

def _h(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _seed_org(fake_fs, name: str, limit: int = 10, active: bool = True) -> str:
    oid = str(uuid.uuid4())
    fake_fs.collection("organisations").document(oid).set({
        "name": name, "contributor_limit": limit,
        "active": active, "created_at": NOW, "updated_at": NOW,
    })
    return oid


def _seed_user(fake_fs, role: str, org_id: str | None = None,
               disabled: bool = False) -> tuple[str, str]:
    uid   = str(uuid.uuid4())
    token = f"tok-{uid}"
    data  = {
        "uid": uid, "email": f"{uid}@test.test", "name": role, "role": role,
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
                 report_status: str = "active") -> str:
    doc_id = str(uuid.uuid4())
    fake_fs.collection("health_reports").document(doc_id).set({
        "client_report_id": str(uuid.uuid4()),
        "pincode": "600001", "category": "general",
        "urgent_referral": "not_assessed",
        "case_count": 1, "reported_date": "2026-12-29", "mode": "individual",
        "org_id": org_id, "uploader_uid": uploader_uid, "uploader_name": "test",
        "status": report_status, "created_at": NOW, "updated_at": NOW,
    })
    return doc_id


def _seed_flag(fake_fs, report_id: str, org_id: str) -> str:
    flag_id = str(uuid.uuid4())
    fake_fs.collection("health_report_flags").document(flag_id).set({
        "report_id": report_id, "flagged_by_uid": "admin",
        "org_id": org_id, "reason": "check", "message": "verify",
        "created_at": NOW,
    })
    return flag_id


def _valid_report_body(cid: str | None = None) -> dict:
    return {
        "client_report_id": cid or str(uuid.uuid4()),
        "pincode": "600001", "category": "general",
        "urgent_referral": "not_assessed",
        "case_count": 1, "reported_date": "2026-12-29", "mode": "individual",
    }


# ══════════════════════════════════════════════════════════════════════════════
# A. Hospital A admin vs Hospital B data
# ══════════════════════════════════════════════════════════════════════════════

class TestHospitalAdminCrossOrgReport:
    """Every attempt by admin_A to touch org_B data must be refused or return nothing."""

    def _two_orgs(self, fake_fs):
        org_a = _seed_org(fake_fs, "HospA")
        org_b = _seed_org(fake_fs, "HospB")
        uid_a, tok_a = _seed_user(fake_fs, "hospital_admin", org_a)
        uid_b, tok_b = _seed_user(fake_fs, "hospital_admin", org_b)
        return org_a, org_b, uid_a, tok_a, uid_b, tok_b

    def test_admin_a_list_reports_returns_zero_for_org_b_data(
            self, client, fake_fs, fake_auth):
        """GET /api/reports/org is scoped to token's org_id; admin A sees nothing of B."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)
        _seed_report(fake_fs, org_b, contrib_b)

        resp = client.get("/api/reports/org", headers=_h(tok_a))
        assert resp.status_code == 200
        assert resp.json()["count"] == 0
        assert resp.json()["org_id"] == org_a

    def test_admin_a_cannot_flag_org_b_report(self, client, fake_fs, fake_auth):
        """Flagging a report from org B by admin A must return 404."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)
        report_b = _seed_report(fake_fs, org_b, contrib_b)

        resp = client.post("/api/corrections/flag", headers=_h(tok_a), json={
            "report_id": report_b, "reason": "attack", "message": "cross-org flag",
        })
        assert resp.status_code == 404

    def test_admin_a_cannot_set_limit_on_org_b(self, client, fake_fs, fake_auth):
        """PATCH /api/org/contributors does not apply to other orgs' contributors."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)

        resp = client.patch(
            f"/api/org/contributors/{contrib_b}/status",
            json={"disabled": True},
            headers=_h(tok_a),
        )
        # Must be 404 (not 403) to avoid leaking existence
        assert resp.status_code == 404

    def test_admin_a_cannot_list_org_b_contributors(self, client, fake_fs, fake_auth):
        """GET /api/org/contributors for admin A returns only org A contributors."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)

        resp = client.get("/api/org/contributors", headers=_h(tok_a))
        assert resp.status_code == 200
        returned_uids = {c["uid"] for c in resp.json()["contributors"]}
        assert contrib_b not in returned_uids

    def test_admin_a_patch_limit_on_org_b_via_url(self, client, fake_fs, fake_auth):
        """PATCH /api/platform/hospitals/{org_b_id}/limit requires platform_admin."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        resp = client.patch(
            f"/api/platform/hospitals/{org_b}/limit",
            json={"contributor_limit": 999},
            headers=_h(tok_a),  # hospital_admin, not platform_admin
        )
        assert resp.status_code == 403

    def test_admin_a_disable_org_b_via_url(self, client, fake_fs, fake_auth):
        """PATCH /api/platform/hospitals/{org_b_id}/status requires platform_admin."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        resp = client.patch(
            f"/api/platform/hospitals/{org_b}/status",
            json={"active": False},
            headers=_h(tok_a),
        )
        assert resp.status_code == 403

    def test_admin_a_category_filter_cannot_expose_org_b_reports(
            self, client, fake_fs, fake_auth):
        """Applying a category filter to /api/reports/org still scopes to own org."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)
        _seed_report(fake_fs, org_b, contrib_b)

        resp = client.get("/api/reports/org?category=general", headers=_h(tok_a))
        assert resp.status_code == 200
        assert resp.json()["count"] == 0

    def test_admin_a_status_filter_cannot_expose_org_b_reports(
            self, client, fake_fs, fake_auth):
        """Applying a status filter to /api/reports/org still scopes to own org."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        contrib_b, _ = _seed_user(fake_fs, "contributor", org_b)
        _seed_report(fake_fs, org_b, contrib_b)

        resp = client.get("/api/reports/org?status=active", headers=_h(tok_a))
        assert resp.status_code == 200
        assert resp.json()["count"] == 0


# ══════════════════════════════════════════════════════════════════════════════
# B. Contributor A vs Contributor B — same org
# ══════════════════════════════════════════════════════════════════════════════

class TestContributorSameOrgIsolation:
    """Contributors in the same org cannot access each other's reports."""

    def _same_org_contribs(self, fake_fs):
        org = _seed_org(fake_fs, "SharedOrg")
        uid_a, tok_a = _seed_user(fake_fs, "contributor", org)
        uid_b, tok_b = _seed_user(fake_fs, "contributor", org)
        return org, uid_a, tok_a, uid_b, tok_b

    def test_contributor_a_list_excludes_contributor_b_reports(
            self, client, fake_fs, fake_auth):
        """GET /api/reports returns only the calling contributor's own reports."""
        org, uid_a, tok_a, uid_b, tok_b = self._same_org_contribs(fake_fs)
        report_b = _seed_report(fake_fs, org, uid_b)

        resp = client.get("/api/reports", headers=_h(tok_a))
        assert resp.status_code == 200
        ids_seen = {r["id"] for r in resp.json()["reports"]}
        assert report_b not in ids_seen

    def test_contributor_a_cannot_respond_to_b_flagged_report(
            self, client, fake_fs, fake_auth):
        """Contributor A must get 403 when responding to a flag on B's report."""
        org, uid_a, tok_a, uid_b, tok_b = self._same_org_contribs(fake_fs)
        report_b = _seed_report(fake_fs, org, uid_b, report_status="flagged")
        _seed_flag(fake_fs, report_b, org)

        resp = client.post("/api/corrections/respond", headers=_h(tok_a), json={
            "report_id": report_b,
            "response":  "confirmed",
        })
        assert resp.status_code == 403

    def test_contributor_a_cannot_correct_b_flagged_report(
            self, client, fake_fs, fake_auth):
        """Contributor A must get 403 when correcting a flag on B's report."""
        org, uid_a, tok_a, uid_b, tok_b = self._same_org_contribs(fake_fs)
        report_b = _seed_report(fake_fs, org, uid_b, report_status="flagged")
        _seed_flag(fake_fs, report_b, org)

        resp = client.post("/api/corrections/respond", headers=_h(tok_a), json={
            "report_id":     report_b,
            "response":      "corrected",
            "new_case_count": 5,
        })
        assert resp.status_code == 403


# ══════════════════════════════════════════════════════════════════════════════
# C. Cross-org contributor attacks
# ══════════════════════════════════════════════════════════════════════════════

class TestContributorCrossOrgAttacks:
    """Contributor from org A cannot touch org B's reports."""

    def _two_orgs(self, fake_fs):
        org_a = _seed_org(fake_fs, "ContribOrgA")
        org_b = _seed_org(fake_fs, "ContribOrgB")
        uid_a, tok_a = _seed_user(fake_fs, "contributor", org_a)
        uid_b, tok_b = _seed_user(fake_fs, "contributor", org_b)
        return org_a, org_b, uid_a, tok_a, uid_b, tok_b

    def test_contributor_a_list_cannot_see_org_b_reports(
            self, client, fake_fs, fake_auth):
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        report_b = _seed_report(fake_fs, org_b, uid_b)

        resp = client.get("/api/reports", headers=_h(tok_a))
        assert resp.status_code == 200
        ids = {r["id"] for r in resp.json()["reports"]}
        assert report_b not in ids

    def test_contributor_a_cannot_respond_to_org_b_flag(
            self, client, fake_fs, fake_auth):
        """Org B's flagged report: contributor A must get 403 (uploader_uid mismatch)."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        report_b = _seed_report(fake_fs, org_b, uid_b, report_status="flagged")
        _seed_flag(fake_fs, report_b, org_b)

        resp = client.post("/api/corrections/respond", headers=_h(tok_a), json={
            "report_id": report_b,
            "response":  "confirmed",
        })
        assert resp.status_code == 403

    def test_contributor_a_submit_report_stored_with_own_org_id(
            self, client, fake_fs, fake_auth):
        """Even if someone could inject an org_id in the body it must be ignored."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        body = _valid_report_body()
        # Backend must ignore any org_id in the body — only the token's org_id counts.
        body["org_id"] = org_b   # injection attempt
        resp = client.post("/api/reports", json=body, headers=_h(tok_a))
        assert resp.status_code == 201
        assert resp.json()["org_id"] == org_a   # token org wins

    def test_contributor_a_cannot_read_reports_as_org_admin(
            self, client, fake_fs, fake_auth):
        """Contributors cannot call /api/reports/org at all."""
        org_a, org_b, uid_a, tok_a, uid_b, tok_b = self._two_orgs(fake_fs)
        resp = client.get("/api/reports/org", headers=_h(tok_a))
        assert resp.status_code == 403


# ══════════════════════════════════════════════════════════════════════════════
# D. platform_admin cannot read report contents
# ══════════════════════════════════════════════════════════════════════════════

class TestPlatformAdminCannotReadReports:
    """
    platform_admin has no role in the report submission/reading pipeline.
    Both GET /api/reports and GET /api/reports/org must deny platform_admin.
    """

    def _platform_admin(self, fake_fs):
        uid   = str(__import__("uuid").uuid4())
        token = f"pa-{uid}"
        from tests.conftest import _FAKE_AUTH
        _FAKE_AUTH.register_token(token, {"uid": uid, "role": "platform_admin"})
        fake_fs.collection("users").document(uid).set({
            "uid": uid, "role": "platform_admin",
            "disabled": False, "created_at": NOW, "updated_at": NOW,
        })
        return uid, token

    def test_platform_admin_cannot_get_contributor_reports(
            self, client, fake_fs, fake_auth):
        _, tok = self._platform_admin(fake_fs)
        resp = client.get("/api/reports", headers=_h(tok))
        assert resp.status_code == 403

    def test_platform_admin_cannot_get_org_reports(
            self, client, fake_fs, fake_auth):
        _, tok = self._platform_admin(fake_fs)
        resp = client.get("/api/reports/org", headers=_h(tok))
        assert resp.status_code == 403

    def test_platform_admin_cannot_flag_reports(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "PaFlagOrg")
        contrib, _ = _seed_user(fake_fs, "contributor", org)
        report_id  = _seed_report(fake_fs, org, contrib)
        _, tok     = self._platform_admin(fake_fs)

        resp = client.post("/api/corrections/flag", headers=_h(tok), json={
            "report_id": report_id, "reason": "x", "message": "y",
        })
        assert resp.status_code == 403

    def test_platform_admin_cannot_respond_to_flag(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "PaRespondOrg")
        contrib, _ = _seed_user(fake_fs, "contributor", org)
        report_id  = _seed_report(fake_fs, org, contrib, report_status="flagged")
        _, tok     = self._platform_admin(fake_fs)

        resp = client.post("/api/corrections/respond", headers=_h(tok), json={
            "report_id": report_id, "response": "confirmed",
        })
        assert resp.status_code == 403


# ══════════════════════════════════════════════════════════════════════════════
# E. ID-substitution attacks
# ══════════════════════════════════════════════════════════════════════════════

class TestIDSubstitution:
    """
    Provide a foreign report_id or contributor_id directly in the body/URL.
    The server must reject it regardless of what ID the caller supplies.
    """

    def test_flag_nonexistent_report_id_returns_404(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "FlagNonexistent")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.post("/api/corrections/flag", headers=_h(tok), json={
            "report_id": str(uuid.uuid4()),  # random ID not in Firestore
            "reason":    "x", "message": "y",
        })
        assert resp.status_code == 404

    def test_respond_nonexistent_report_id_returns_404(self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "RespondNonexistent")
        _, tok = _seed_user(fake_fs, "contributor", org)
        resp = client.post("/api/corrections/respond", headers=_h(tok), json={
            "report_id": str(uuid.uuid4()),
            "response":  "confirmed",
        })
        assert resp.status_code == 404

    def test_disable_nonexistent_contributor_returns_404(
            self, client, fake_fs, fake_auth):
        org = _seed_org(fake_fs, "DisableNonexistent")
        _, tok = _seed_user(fake_fs, "hospital_admin", org)
        resp = client.patch(
            f"/api/org/contributors/{uuid.uuid4()}/status",
            json={"disabled": True},
            headers=_h(tok),
        )
        assert resp.status_code == 404

    def test_flag_report_in_body_belonging_to_other_org(
            self, client, fake_fs, fake_auth):
        """
        Admin A supplies org B's report_id in the flag body.
        Must get 404, not 201.
        """
        org_a = _seed_org(fake_fs, "SubstA")
        org_b = _seed_org(fake_fs, "SubstB")
        _, tok_a       = _seed_user(fake_fs, "hospital_admin", org_a)
        contrib_b, _   = _seed_user(fake_fs, "contributor", org_b)
        report_b       = _seed_report(fake_fs, org_b, contrib_b)

        resp = client.post("/api/corrections/flag", headers=_h(tok_a), json={
            "report_id": report_b, "reason": "subst", "message": "test",
        })
        assert resp.status_code == 404

    def test_respond_to_flag_on_report_owned_by_other_org(
            self, client, fake_fs, fake_auth):
        """
        Contributor A supplies org B's flagged report_id in the respond body.
        Must get 403 (uploader_uid mismatch fires first).
        """
        org_a = _seed_org(fake_fs, "SubstRespondA")
        org_b = _seed_org(fake_fs, "SubstRespondB")
        uid_a, tok_a   = _seed_user(fake_fs, "contributor", org_a)
        contrib_b, _   = _seed_user(fake_fs, "contributor", org_b)
        report_b       = _seed_report(fake_fs, org_b, contrib_b, report_status="flagged")
        _seed_flag(fake_fs, report_b, org_b)

        resp = client.post("/api/corrections/respond", headers=_h(tok_a), json={
            "report_id": report_b, "response": "confirmed",
        })
        assert resp.status_code == 403


# ══════════════════════════════════════════════════════════════════════════════
# F. Query-param injection — trying to override org_id via URL params
# ══════════════════════════════════════════════════════════════════════════════

class TestQueryParamInjection:
    """
    Passing ?org_id= in the query string must have no effect;
    org_id must always come from the verified token.
    """

    def test_org_id_query_param_on_report_list_is_ignored(
            self, client, fake_fs, fake_auth):
        """
        A contributor passes ?org_id=<org_b_id> to GET /api/reports.
        Only their own reports must be returned.
        """
        org_a = _seed_org(fake_fs, "QpOrgA")
        org_b = _seed_org(fake_fs, "QpOrgB")
        uid_a, tok_a = _seed_user(fake_fs, "contributor", org_a)
        uid_b, _     = _seed_user(fake_fs, "contributor", org_b)
        report_a = _seed_report(fake_fs, org_a, uid_a)
        report_b = _seed_report(fake_fs, org_b, uid_b)

        resp = client.get(f"/api/reports?org_id={org_b}", headers=_h(tok_a))
        assert resp.status_code == 200
        ids = {r["id"] for r in resp.json()["reports"]}
        assert report_a in ids
        assert report_b not in ids

    def test_org_id_query_param_on_org_report_list_is_ignored(
            self, client, fake_fs, fake_auth):
        """
        An admin passes ?org_id=<org_b_id> to GET /api/reports/org.
        Only their own org's reports must be returned.
        """
        org_a = _seed_org(fake_fs, "QpAdminOrgA")
        org_b = _seed_org(fake_fs, "QpAdminOrgB")
        _, tok_a       = _seed_user(fake_fs, "hospital_admin", org_a)
        contrib_b, _   = _seed_user(fake_fs, "contributor", org_b)
        report_b       = _seed_report(fake_fs, org_b, contrib_b)

        resp = client.get(f"/api/reports/org?org_id={org_b}", headers=_h(tok_a))
        assert resp.status_code == 200
        ids = {r["id"] for r in resp.json()["reports"]}
        assert report_b not in ids

    def test_org_id_body_field_on_report_submit_is_ignored(
            self, client, fake_fs, fake_auth):
        """
        A contributor injects org_id into the POST /api/reports body.
        The stored document must carry the token's org_id, not the body value.
        """
        org_a = _seed_org(fake_fs, "BodyInjOrgA")
        org_b = _seed_org(fake_fs, "BodyInjOrgB")
        _, tok_a = _seed_user(fake_fs, "contributor", org_a)
        body = _valid_report_body()
        body["org_id"]       = org_b     # injection
        body["uploader_uid"] = "attacker" # injection
        resp = client.post("/api/reports", json=body, headers=_h(tok_a))
        assert resp.status_code == 201
        assert resp.json()["org_id"]      == org_a     # token wins
        assert resp.json()["uploader_uid"] != "attacker"  # token wins


# ══════════════════════════════════════════════════════════════════════════════
# G. Org_id claim missing / tampered
# ══════════════════════════════════════════════════════════════════════════════

class TestMissingOrgIdClaim:
    """
    A token without an org_id claim cannot call get_org_user-gated routes.
    """

    def test_contributor_without_org_id_claim_gets_403_on_submit(
            self, client, fake_fs, fake_auth):
        """Token has role=contributor but no org_id claim → 403 from get_org_user."""
        uid   = str(uuid.uuid4())
        token = f"tok-noid-{uid}"
        fake_fs.collection("users").document(uid).set({
            "uid": uid, "role": "contributor",
            "disabled": False, "created_at": NOW, "updated_at": NOW,
        })
        # Note: no org_id in decoded token
        from tests.conftest import _FAKE_AUTH
        _FAKE_AUTH.register_token(token, {"uid": uid, "role": "contributor"})

        resp = client.post("/api/reports", json=_valid_report_body(), headers=_h(token))
        assert resp.status_code == 403
        assert "org_id" in resp.json()["detail"].lower()

    def test_hospital_admin_without_org_id_claim_gets_403_on_contributor_list(
            self, client, fake_fs, fake_auth):
        uid   = str(uuid.uuid4())
        token = f"tok-noid-admin-{uid}"
        fake_fs.collection("users").document(uid).set({
            "uid": uid, "role": "hospital_admin",
            "disabled": False, "created_at": NOW, "updated_at": NOW,
        })
        from tests.conftest import _FAKE_AUTH
        _FAKE_AUTH.register_token(token, {"uid": uid, "role": "hospital_admin"})

        resp = client.get("/api/org/contributors", headers=_h(token))
        assert resp.status_code == 403
        assert "org_id" in resp.json()["detail"].lower()
