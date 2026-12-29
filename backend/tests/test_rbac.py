"""
test_rbac.py
------------
Tests for the new multi-role backend.

Covered claims:
  1. Contributor limit is enforced (no more than N active contributors).
  2. Hospital A's admin cannot see or change Hospital B's contributors.
  3. Contributors cannot call hospital_admin or platform_admin routes.
"""

import uuid
from datetime import datetime, timezone

import pytest

NOW = datetime.now(timezone.utc)


# ══════════════════════════════════════════════════════════════════════════════
# Helpers
# ══════════════════════════════════════════════════════════════════════════════

def _headers(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


def _seed_org(fake_fs, name: str, limit: int, active: bool = True) -> str:
    """Insert an organisation document and return its org_id."""
    org_id = str(uuid.uuid4())
    fake_fs.collection("organisations").document(org_id).set({
        "name":              name,
        "contributor_limit": limit,
        "active":            active,
        "created_at":        NOW,
        "updated_at":        NOW,
    })
    return org_id


def _seed_user(fake_fs, role: str, org_id: str | None = None,
               disabled: bool = False) -> tuple[str, str]:
    """
    Insert a user document and register a fake token.
    Returns (uid, token_string).
    """
    uid   = str(uuid.uuid4())
    token = f"tok-{uid}"
    data  = {
        "uid":        uid,
        "email":      f"{uid}@test.test",
        "name":       role,
        "role":       role,
        "disabled":   disabled,
        "created_at": NOW,
        "updated_at": NOW,
    }
    if org_id:
        data["org_id"] = org_id
    fake_fs.collection("users").document(uid).set(data)

    decoded = {"uid": uid, "role": role}
    if org_id:
        decoded["org_id"] = org_id

    # Import here so the module is loaded after fakes are injected.
    from tests.conftest import _FAKE_AUTH
    _FAKE_AUTH.register_token(token, decoded)

    return uid, token


def _seed_contributor_in_fs(fake_fs, org_id: str, disabled: bool = False) -> str:
    """Insert a contributor user directly (bypassing the POST endpoint) for setup."""
    uid = str(uuid.uuid4())
    fake_fs.collection("users").document(uid).set({
        "uid":        uid,
        "email":      f"{uid}@test.test",
        "name":       "contributor",
        "role":       "contributor",
        "org_id":     org_id,
        "disabled":   disabled,
        "created_at": NOW,
        "updated_at": NOW,
    })
    return uid


# ══════════════════════════════════════════════════════════════════════════════
# 1. Contributor limit
# ══════════════════════════════════════════════════════════════════════════════

class TestContributorLimit:
    """The limit is enforced when creating contributors via POST /api/org/contributors."""

    def test_create_up_to_limit_succeeds(self, client, fake_fs, fake_auth):
        """Creating exactly `limit` contributors should all succeed."""
        limit  = 2
        org_id = _seed_org(fake_fs, "LimitHospital", limit)
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        for i in range(limit):
            email = f"c{i}-{uuid.uuid4()}@limit.test"
            resp  = client.post(
                "/api/org/contributors",
                json={"email": email, "display_name": f"C{i}"},
                headers=_headers(admin_tok),
            )
            assert resp.status_code == 201, f"attempt {i}: {resp.json()}"

    def test_create_over_limit_rejected(self, client, fake_fs, fake_auth):
        """Creating limit+1 contributors must return 409."""
        limit  = 2
        org_id = _seed_org(fake_fs, "OverLimitHospital", limit)
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        # Fill up to the limit.
        for i in range(limit):
            email = f"c{i}-{uuid.uuid4()}@overlimit.test"
            r = client.post(
                "/api/org/contributors",
                json={"email": email},
                headers=_headers(admin_tok),
            )
            assert r.status_code == 201, f"setup attempt {i} failed: {r.json()}"

        # One more should fail.
        over_resp = client.post(
            "/api/org/contributors",
            json={"email": f"over-{uuid.uuid4()}@overlimit.test"},
            headers=_headers(admin_tok),
        )
        assert over_resp.status_code == 409
        assert "limit" in over_resp.json()["detail"].lower()

    def test_disabled_contributor_does_not_count_toward_limit(
        self, client, fake_fs, fake_auth
    ):
        """A disabled contributor must not consume a slot."""
        limit  = 1
        org_id = _seed_org(fake_fs, "DisabledSlotHospital", limit)
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        # Seed one disabled contributor directly — takes no active slot.
        _seed_contributor_in_fs(fake_fs, org_id, disabled=True)

        # Creating an active contributor should succeed (slot is free).
        resp = client.post(
            "/api/org/contributors",
            json={"email": f"active-{uuid.uuid4()}@test.test"},
            headers=_headers(admin_tok),
        )
        assert resp.status_code == 201, resp.json()


# ══════════════════════════════════════════════════════════════════════════════
# 2. Hospital isolation — A cannot see or change B's contributors
# ══════════════════════════════════════════════════════════════════════════════

class TestHospitalIsolation:
    """org_id is taken from the token; admins only see their own contributors."""

    def test_list_returns_only_own_contributors(self, client, fake_fs, fake_auth):
        org_a = _seed_org(fake_fs, "HospA", 10)
        org_b = _seed_org(fake_fs, "HospB", 10)
        _, admin_a = _seed_user(fake_fs, "hospital_admin", org_a)
        _, admin_b = _seed_user(fake_fs, "hospital_admin", org_b)

        # Seed one contributor in each org.
        uid_a = _seed_contributor_in_fs(fake_fs, org_a)
        uid_b = _seed_contributor_in_fs(fake_fs, org_b)

        resp_a = client.get("/api/org/contributors", headers=_headers(admin_a))
        resp_b = client.get("/api/org/contributors", headers=_headers(admin_b))

        assert resp_a.status_code == 200
        assert resp_b.status_code == 200

        uids_a = {c["uid"] for c in resp_a.json()["contributors"]}
        uids_b = {c["uid"] for c in resp_b.json()["contributors"]}

        assert uid_a in uids_a
        assert uid_b not in uids_a   # A cannot see B's contributor

        assert uid_b in uids_b
        assert uid_a not in uids_b   # B cannot see A's contributor

    def test_admin_a_cannot_disable_b_contributor(self, client, fake_fs, fake_auth):
        org_a = _seed_org(fake_fs, "IsoHospA", 10)
        org_b = _seed_org(fake_fs, "IsoHospB", 10)
        _, admin_a = _seed_user(fake_fs, "hospital_admin", org_a)

        # Contributor belongs to org_b.
        uid_b = _seed_contributor_in_fs(fake_fs, org_b)

        resp = client.patch(
            f"/api/org/contributors/{uid_b}/status",
            json={"disabled": True},
            headers=_headers(admin_a),
        )
        # Must be 404 (not 403) to avoid leaking existence.
        assert resp.status_code == 404

    def test_admin_a_cannot_disable_b_admin(self, client, fake_fs, fake_auth):
        """Admins can only target contributors; a user with role=hospital_admin in another org is also not found."""
        org_a = _seed_org(fake_fs, "CrossAdminA", 10)
        org_b = _seed_org(fake_fs, "CrossAdminB", 10)
        _, admin_a = _seed_user(fake_fs, "hospital_admin", org_a)
        uid_b, _   = _seed_user(fake_fs, "hospital_admin", org_b)

        resp = client.patch(
            f"/api/org/contributors/{uid_b}/status",
            json={"disabled": True},
            headers=_headers(admin_a),
        )
        # Role is hospital_admin, not contributor → not found.
        assert resp.status_code == 404


# ══════════════════════════════════════════════════════════════════════════════
# 3. Contributors cannot call admin routes
# ══════════════════════════════════════════════════════════════════════════════

class TestContributorCannotCallAdminRoutes:
    """Contributors must receive 403 on all platform_admin and hospital_admin endpoints."""

    def _contributor(self, fake_fs, fake_auth):
        org_id = _seed_org(fake_fs, "ContribOrg", 10)
        uid, tok = _seed_user(fake_fs, "contributor", org_id)
        return uid, tok

    def test_contributor_cannot_list_hospitals(self, client, fake_fs, fake_auth):
        _, tok = self._contributor(fake_fs, fake_auth)
        resp = client.get("/api/platform/hospitals", headers=_headers(tok))
        assert resp.status_code == 403

    def test_contributor_cannot_create_hospital(self, client, fake_fs, fake_auth):
        _, tok = self._contributor(fake_fs, fake_auth)
        resp = client.post(
            "/api/platform/hospitals",
            json={"name": "Evil Corp", "admin_email": "hack@evil.test"},
            headers=_headers(tok),
        )
        assert resp.status_code == 403

    def test_contributor_cannot_set_limit(self, client, fake_fs, fake_auth):
        _, tok = self._contributor(fake_fs, fake_auth)
        resp = client.patch(
            "/api/platform/hospitals/someorgid/limit",
            json={"contributor_limit": 999},
            headers=_headers(tok),
        )
        assert resp.status_code == 403

    def test_contributor_cannot_list_contributors(self, client, fake_fs, fake_auth):
        _, tok = self._contributor(fake_fs, fake_auth)
        resp = client.get("/api/org/contributors", headers=_headers(tok))
        assert resp.status_code == 403

    def test_contributor_cannot_create_contributor(self, client, fake_fs, fake_auth):
        _, tok = self._contributor(fake_fs, fake_auth)
        resp = client.post(
            "/api/org/contributors",
            json={"email": f"new-{uuid.uuid4()}@test.test"},
            headers=_headers(tok),
        )
        assert resp.status_code == 403

    def test_contributor_cannot_disable_contributor(self, client, fake_fs, fake_auth):
        _, tok = self._contributor(fake_fs, fake_auth)
        resp = client.patch(
            f"/api/org/contributors/{uuid.uuid4()}/status",
            json={"disabled": True},
            headers=_headers(tok),
        )
        assert resp.status_code == 403


# ══════════════════════════════════════════════════════════════════════════════
# 4. Unauthenticated requests are rejected
# ══════════════════════════════════════════════════════════════════════════════

class TestUnauthenticated:
    def test_no_token_platform(self, client):
        resp = client.get("/api/platform/hospitals")
        assert resp.status_code == 401

    def test_no_token_org(self, client):
        resp = client.get("/api/org/contributors")
        assert resp.status_code == 401


# ══════════════════════════════════════════════════════════════════════════════
# 5. Platform admin happy-path smoke test
# ══════════════════════════════════════════════════════════════════════════════

class TestPlatformAdminSmoke:
    def _platform_admin(self, fake_fs):
        uid   = str(uuid.uuid4())
        token = f"pa-{uid}"
        from tests.conftest import _FAKE_AUTH
        _FAKE_AUTH.register_token(token, {"uid": uid, "role": "platform_admin"})
        fake_fs.collection("users").document(uid).set({
            "uid": uid, "role": "platform_admin",
            "disabled": False, "created_at": NOW, "updated_at": NOW,
        })
        return uid, token

    def test_create_and_list_hospital(self, client, fake_fs, fake_auth):
        _, tok = self._platform_admin(fake_fs)
        email  = f"admin-{uuid.uuid4()}@hosp.test"

        create_resp = client.post(
            "/api/platform/hospitals",
            json={"name": "City Hospital", "admin_email": email, "contributor_limit": 3},
            headers=_headers(tok),
        )
        assert create_resp.status_code == 201
        body = create_resp.json()
        assert body["name"] == "City Hospital"
        assert body["contributor_limit"] == 3
        assert "admin_uid" in body
        # Password must NOT appear in response.
        assert "password" not in str(body).lower() or body.get("password") is None

        list_resp = client.get("/api/platform/hospitals", headers=_headers(tok))
        assert list_resp.status_code == 200
        org_ids = [h["org_id"] for h in list_resp.json()["hospitals"]]
        assert body["org_id"] in org_ids

    def test_set_limit(self, client, fake_fs, fake_auth):
        _, tok  = self._platform_admin(fake_fs)
        org_id  = _seed_org(fake_fs, "LimitSetHosp", 5)

        resp = client.patch(
            f"/api/platform/hospitals/{org_id}/limit",
            json={"contributor_limit": 20},
            headers=_headers(tok),
        )
        assert resp.status_code == 200
        assert resp.json()["contributor_limit"] == 20

    def test_disable_hospital(self, client, fake_fs, fake_auth):
        _, tok  = self._platform_admin(fake_fs)
        org_id  = _seed_org(fake_fs, "DisableHosp", 5, active=True)

        resp = client.patch(
            f"/api/platform/hospitals/{org_id}/status",
            json={"active": False},
            headers=_headers(tok),
        )
        assert resp.status_code == 200
        assert resp.json()["active"] is False


# ══════════════════════════════════════════════════════════════════════════════
# 6. Re-enabling a contributor enforces the limit (issue 1)
# ══════════════════════════════════════════════════════════════════════════════

class TestReenableLimit:
    """
    Re-enabling a disabled contributor must run the same transactional limit
    check as creating a new one.
    """

    def test_reenable_allowed_when_slot_free(self, client, fake_fs, fake_auth):
        """Re-enabling when a slot is available succeeds."""
        limit  = 1
        org_id = _seed_org(fake_fs, "ReenableOk", limit)
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        # Seed one disabled contributor — no active slot consumed.
        c_uid = _seed_contributor_in_fs(fake_fs, org_id, disabled=True)

        resp = client.patch(
            f"/api/org/contributors/{c_uid}/status",
            json={"disabled": False},
            headers=_headers(admin_tok),
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json()["disabled"] is False

    def test_reenable_blocked_when_at_limit(self, client, fake_fs, fake_auth):
        """Re-enabling when the org is already at its active limit returns 409."""
        limit  = 1
        org_id = _seed_org(fake_fs, "ReenableFull", limit)
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        # Seed one ACTIVE and one DISABLED contributor.
        _seed_contributor_in_fs(fake_fs, org_id, disabled=False)   # fills the slot
        disabled_uid = _seed_contributor_in_fs(fake_fs, org_id, disabled=True)

        resp = client.patch(
            f"/api/org/contributors/{disabled_uid}/status",
            json={"disabled": False},
            headers=_headers(admin_tok),
        )
        assert resp.status_code == 409
        assert "limit" in resp.json()["detail"].lower()

    def test_disable_does_not_check_limit(self, client, fake_fs, fake_auth):
        """Disabling a contributor never needs a limit check and always succeeds."""
        limit  = 1
        org_id = _seed_org(fake_fs, "DisableNoLimit", limit)
        _, admin_tok = _seed_user(fake_fs, "hospital_admin", org_id)

        # Seed two active contributors — over the limit — but disable should still work.
        c1 = _seed_contributor_in_fs(fake_fs, org_id, disabled=False)
        _seed_contributor_in_fs(fake_fs, org_id, disabled=False)

        resp = client.patch(
            f"/api/org/contributors/{c1}/status",
            json={"disabled": True},
            headers=_headers(admin_tok),
        )
        assert resp.status_code == 200, resp.json()
        assert resp.json()["disabled"] is True


# ══════════════════════════════════════════════════════════════════════════════
# 7. Transaction count passes the transaction object (issue 2)
# ══════════════════════════════════════════════════════════════════════════════

class TestTransactionCountUsesTransaction:
    """
    The count query inside _run (create) and _run_enable (re-enable) must
    pass the transaction object to .get(), not call a bare .get() outside
    the transaction.  We verify this by inspecting the source directly.
    """

    def test_create_count_passes_transaction_object(self):
        import inspect
        from app.routes.org_contributors import create_contributor
        source = inspect.getsource(create_contributor)
        # The inner _run function's count query must end with get(transaction=txn)
        assert "get(transaction=txn)" in source, (
            "_run count query does not pass transaction=txn to .get()"
        )

    def test_reenable_count_passes_transaction_object(self):
        import inspect
        from app.routes.org_contributors import set_contributor_status
        source = inspect.getsource(set_contributor_status)
        assert "get(transaction=txn)" in source, (
            "_run_enable count query does not pass transaction=txn to .get()"
        )


# ══════════════════════════════════════════════════════════════════════════════
# 8. No orphan organisation when admin account creation fails (issue 3)
# ══════════════════════════════════════════════════════════════════════════════

class TestNoOrphanOrgOnAuthFailure:
    """
    If create_user raises EmailAlreadyExistsError, the organisation document
    written earlier must be deleted before the error is returned.
    """

    def _platform_admin(self, fake_fs):
        uid   = str(uuid.uuid4())
        token = f"pa-{uid}"
        from tests.conftest import _FAKE_AUTH
        _FAKE_AUTH.register_token(token, {"uid": uid, "role": "platform_admin"})
        fake_fs.collection("users").document(uid).set({
            "uid": uid, "role": "platform_admin",
            "disabled": False, "created_at": NOW, "updated_at": NOW,
        })
        return uid, token

    def test_duplicate_admin_email_leaves_no_org(self, client, fake_fs, fake_auth):
        _, tok = self._platform_admin(fake_fs)

        # Pre-register the email so the second create_user call will fail.
        email = f"dup-admin-{uuid.uuid4()}@test.test"
        fake_auth.create_user(email=email, password="x" * 32, display_name="Existing")

        orgs_before = len(list(fake_fs._data.get("organisations", {}).keys()))

        resp = client.post(
            "/api/platform/hospitals",
            json={"name": "Ghost Hospital", "admin_email": email},
            headers=_headers(tok),
        )
        assert resp.status_code == 409

        orgs_after = len(list(fake_fs._data.get("organisations", {}).keys()))
        assert orgs_after == orgs_before, (
            f"An orphan organisation document was left behind "
            f"(before={orgs_before}, after={orgs_after})"
        )


# ══════════════════════════════════════════════════════════════════════════════
# 9. Revoked or disabled user gets 401, not 500 or 403 (issue 4)
# ══════════════════════════════════════════════════════════════════════════════

class TestRevokedOrDisabledUser:
    """
    A token that verify_id_token raises RevokedIdTokenError for must yield
    HTTP 401 (not 500).  A Firestore-disabled user (disabled=True in users doc)
    hitting a get_org_user-gated route must also yield HTTP 401 (not 403).
    """

    def test_revoked_token_returns_401(self, client, fake_auth):
        """
        Register a token that triggers RevokedIdTokenError on verification.
        Any protected route should return 401.
        """
        import sys
        fa_auth_mod = sys.modules["firebase_admin.auth"]
        raw_token   = f"revoked-{uuid.uuid4()}"

        original_verify = fa_auth_mod.verify_id_token

        def _patched(token, check_revoked=False, **kwargs):
            if token == raw_token:
                raise FakeFirebaseAuth.RevokedIdTokenError("revoked")
            return original_verify(token, check_revoked=check_revoked, **kwargs)

        fa_auth_mod.verify_id_token = _patched
        try:
            resp = client.get(
                "/api/platform/hospitals",
                headers={"Authorization": f"Bearer {raw_token}"},
            )
            assert resp.status_code == 401, resp.json()
            assert "revoked" in resp.json()["detail"].lower()
        finally:
            fa_auth_mod.verify_id_token = original_verify

    def test_disabled_firestore_user_returns_401(self, client, fake_fs, fake_auth):
        """
        A user whose Firestore document has disabled=True must get 401,
        not 403, on a get_org_user-gated endpoint.
        """
        org_id = _seed_org(fake_fs, "DisabledUserOrg", 5)
        # Create a hospital_admin who is disabled.
        uid, tok = _seed_user(fake_fs, "hospital_admin", org_id, disabled=True)

        resp = client.get("/api/org/contributors", headers=_headers(tok))
        assert resp.status_code == 401, resp.json()
        assert "disabled" in resp.json()["detail"].lower()


# Need the class name in scope for the revoked-token test.
from tests.conftest import FakeFirebaseAuth  # noqa: E402
