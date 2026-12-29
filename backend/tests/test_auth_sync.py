"""
test_auth_sync.py
-----------------
Tests for two new behaviours:

1. Firebase Auth account state is kept in sync when a contributor is
   disabled or re-enabled:
     - disable: update_user(disabled=True) is called, then
       revoke_refresh_tokens() is called.
     - re-enable: update_user(disabled=False) is called (no revocation).

2. Auth failures on update_user / revoke_refresh_tokens do NOT surface as
   HTTP 500 — the Firestore update has already committed and the admin
   gets a 200.  The backend logs the error but continues.
"""

import uuid
from datetime import datetime, timezone
from unittest.mock import patch, call

import pytest

NOW = datetime.now(timezone.utc)


# ══════════════════════════════════════════════════════════════════════════════
# Helpers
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


def _seed_contributor(fake_fs, fake_auth, org_id: str,
                      disabled: bool = False) -> tuple[str, str]:
    """Create a contributor both in fake Firestore and fake Firebase Auth."""
    uid, tok = _seed_user(fake_fs, "contributor", org_id, disabled=disabled)
    email = f"{uid}@test.test"
    # Register in fake Auth so update_user / revoke_refresh_tokens can find the uid.
    if email not in fake_auth._by_email:
        fake_auth.create_user(email=email, password="x" * 16, display_name="contrib")
        # Overwrite the auto-generated uid with the one we chose.
        old_user = fake_auth._by_email[email]
        fake_auth._by_uid.pop(old_user.uid, None)
        from tests.conftest import FakeAuthUser
        real_user = FakeAuthUser(uid, email, "contrib")
        real_user.disabled = disabled
        fake_auth._by_email[email] = real_user
        fake_auth._by_uid[uid]     = real_user
    return uid, tok


# ══════════════════════════════════════════════════════════════════════════════
# 1. Firebase Auth is updated when contributor is disabled
# ══════════════════════════════════════════════════════════════════════════════

class TestDisableCallsAuthSDK:

    def test_disable_calls_update_user_and_revoke(
            self, client, fake_fs, fake_auth):
        """
        PATCH …/status {disabled: true} must call:
          firebase_admin.auth.update_user(uid, disabled=True)
          firebase_admin.auth.revoke_refresh_tokens(uid)
        in that order.
        """
        import sys
        fa_auth_mod = sys.modules["firebase_admin.auth"]

        org_id = _seed_org(fake_fs, "DisableAuthOrg")
        _, admin_tok          = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _        = _seed_contributor(fake_fs, fake_auth, org_id)

        calls_recorded = []

        original_update  = fa_auth_mod.update_user
        original_revoke  = fa_auth_mod.revoke_refresh_tokens

        def _mock_update(uid, **kwargs):
            calls_recorded.append(("update_user", uid, kwargs))
            return original_update(uid, **kwargs)

        def _mock_revoke(uid):
            calls_recorded.append(("revoke_refresh_tokens", uid))
            return original_revoke(uid)

        fa_auth_mod.update_user         = _mock_update
        fa_auth_mod.revoke_refresh_tokens = _mock_revoke
        try:
            resp = client.patch(
                f"/api/org/contributors/{contrib_uid}/status",
                json={"disabled": True},
                headers=_h(admin_tok),
            )
            assert resp.status_code == 200, resp.json()
        finally:
            fa_auth_mod.update_user         = original_update
            fa_auth_mod.revoke_refresh_tokens = original_revoke

        assert ("update_user", contrib_uid, {"disabled": True}) in calls_recorded, \
            f"update_user not called; recorded={calls_recorded}"
        assert ("revoke_refresh_tokens", contrib_uid) in calls_recorded, \
            f"revoke_refresh_tokens not called; recorded={calls_recorded}"

        # update_user must come BEFORE revoke_refresh_tokens
        update_idx = next(
            i for i, c in enumerate(calls_recorded)
            if c[0] == "update_user" and c[1] == contrib_uid
        )
        revoke_idx = next(
            i for i, c in enumerate(calls_recorded)
            if c[0] == "revoke_refresh_tokens" and c[1] == contrib_uid
        )
        assert update_idx < revoke_idx, "update_user must precede revoke_refresh_tokens"

    def test_disable_sets_disabled_flag_in_fake_auth(
            self, client, fake_fs, fake_auth):
        """The fake Auth user's disabled flag is flipped to True."""
        org_id = _seed_org(fake_fs, "DisabledFlagOrg")
        _, admin_tok          = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _        = _seed_contributor(fake_fs, fake_auth, org_id)

        resp = client.patch(
            f"/api/org/contributors/{contrib_uid}/status",
            json={"disabled": True},
            headers=_h(admin_tok),
        )
        assert resp.status_code == 200

        auth_user = fake_auth._by_uid.get(contrib_uid)
        assert auth_user is not None
        assert auth_user.disabled is True, "Firebase Auth user was not disabled"

    def test_disable_also_updates_firestore(self, client, fake_fs, fake_auth):
        """Firestore users/{uid}.disabled is set to True alongside Auth."""
        org_id = _seed_org(fake_fs, "DisableFirestoreOrg")
        _, admin_tok   = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _ = _seed_contributor(fake_fs, fake_auth, org_id)

        resp = client.patch(
            f"/api/org/contributors/{contrib_uid}/status",
            json={"disabled": True},
            headers=_h(admin_tok),
        )
        assert resp.status_code == 200

        doc = fake_fs.collection("users").document(contrib_uid).get()
        assert doc.to_dict()["disabled"] is True


# ══════════════════════════════════════════════════════════════════════════════
# 2. Firebase Auth is updated when contributor is re-enabled
# ══════════════════════════════════════════════════════════════════════════════

class TestReenableCallsAuthSDK:

    def test_reenable_calls_update_user_not_revoke(
            self, client, fake_fs, fake_auth):
        """
        PATCH …/status {disabled: false} must call:
          firebase_admin.auth.update_user(uid, disabled=False)
        and must NOT call revoke_refresh_tokens.
        """
        import sys
        fa_auth_mod = sys.modules["firebase_admin.auth"]

        org_id = _seed_org(fake_fs, "ReenableAuthOrg")
        _, admin_tok          = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _        = _seed_contributor(fake_fs, fake_auth, org_id,
                                                  disabled=True)

        calls_recorded = []

        original_update  = fa_auth_mod.update_user
        original_revoke  = fa_auth_mod.revoke_refresh_tokens

        def _mock_update(uid, **kwargs):
            calls_recorded.append(("update_user", uid, kwargs))
            return original_update(uid, **kwargs)

        def _mock_revoke(uid):
            calls_recorded.append(("revoke_refresh_tokens", uid))
            return original_revoke(uid)

        fa_auth_mod.update_user         = _mock_update
        fa_auth_mod.revoke_refresh_tokens = _mock_revoke
        try:
            resp = client.patch(
                f"/api/org/contributors/{contrib_uid}/status",
                json={"disabled": False},
                headers=_h(admin_tok),
            )
            assert resp.status_code == 200, resp.json()
        finally:
            fa_auth_mod.update_user         = original_update
            fa_auth_mod.revoke_refresh_tokens = original_revoke

        assert any(
            c[0] == "update_user" and c[1] == contrib_uid and c[2] == {"disabled": False}
            for c in calls_recorded
        ), f"update_user(disabled=False) not called; recorded={calls_recorded}"

        assert not any(
            c[0] == "revoke_refresh_tokens" and c[1] == contrib_uid
            for c in calls_recorded
        ), "revoke_refresh_tokens must NOT be called on re-enable"

    def test_reenable_sets_disabled_false_in_fake_auth(
            self, client, fake_fs, fake_auth):
        """The fake Auth user's disabled flag is flipped back to False."""
        org_id = _seed_org(fake_fs, "ReenableFlagOrg")
        _, admin_tok          = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _        = _seed_contributor(fake_fs, fake_auth, org_id,
                                                  disabled=True)

        resp = client.patch(
            f"/api/org/contributors/{contrib_uid}/status",
            json={"disabled": False},
            headers=_h(admin_tok),
        )
        assert resp.status_code == 200

        auth_user = fake_auth._by_uid.get(contrib_uid)
        assert auth_user is not None
        assert auth_user.disabled is False, "Firebase Auth user was not re-enabled"


# ══════════════════════════════════════════════════════════════════════════════
# 3. Auth SDK failure does not break the HTTP response
# ══════════════════════════════════════════════════════════════════════════════

class TestAuthSDKFailureIsSilent:
    """
    If update_user or revoke_refresh_tokens raise an exception (e.g. the
    Auth account was manually deleted), the endpoint must still return 200
    because the Firestore update has already committed.
    """

    def test_disable_succeeds_when_update_user_raises(
            self, client, fake_fs, fake_auth):
        import sys
        fa_auth_mod = sys.modules["firebase_admin.auth"]

        org_id = _seed_org(fake_fs, "AuthFailDisableOrg")
        _, admin_tok   = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _ = _seed_contributor(fake_fs, fake_auth, org_id)

        original_update = fa_auth_mod.update_user

        def _boom(uid, **kwargs):
            raise RuntimeError("simulated Auth SDK failure")

        fa_auth_mod.update_user = _boom
        try:
            resp = client.patch(
                f"/api/org/contributors/{contrib_uid}/status",
                json={"disabled": True},
                headers=_h(admin_tok),
            )
        finally:
            fa_auth_mod.update_user = original_update

        # HTTP response must still be 200 — Firestore committed.
        assert resp.status_code == 200, resp.json()
        # Firestore must still reflect disabled=True.
        doc = fake_fs.collection("users").document(contrib_uid).get()
        assert doc.to_dict()["disabled"] is True

    def test_disable_succeeds_when_revoke_raises(
            self, client, fake_fs, fake_auth):
        import sys
        fa_auth_mod = sys.modules["firebase_admin.auth"]

        org_id = _seed_org(fake_fs, "AuthFailRevokeOrg")
        _, admin_tok   = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _ = _seed_contributor(fake_fs, fake_auth, org_id)

        original_revoke = fa_auth_mod.revoke_refresh_tokens

        def _boom(uid):
            raise RuntimeError("simulated revocation failure")

        fa_auth_mod.revoke_refresh_tokens = _boom
        try:
            resp = client.patch(
                f"/api/org/contributors/{contrib_uid}/status",
                json={"disabled": True},
                headers=_h(admin_tok),
            )
        finally:
            fa_auth_mod.revoke_refresh_tokens = original_revoke

        assert resp.status_code == 200, resp.json()

    def test_reenable_succeeds_when_update_user_raises(
            self, client, fake_fs, fake_auth):
        import sys
        fa_auth_mod = sys.modules["firebase_admin.auth"]

        org_id = _seed_org(fake_fs, "AuthFailReenableOrg")
        _, admin_tok   = _seed_user(fake_fs, "hospital_admin", org_id)
        contrib_uid, _ = _seed_contributor(fake_fs, fake_auth, org_id,
                                           disabled=True)

        original_update = fa_auth_mod.update_user

        def _boom(uid, **kwargs):
            raise RuntimeError("simulated Auth SDK failure on re-enable")

        fa_auth_mod.update_user = _boom
        try:
            resp = client.patch(
                f"/api/org/contributors/{contrib_uid}/status",
                json={"disabled": False},
                headers=_h(admin_tok),
            )
        finally:
            fa_auth_mod.update_user = original_update

        assert resp.status_code == 200, resp.json()
        # Firestore must reflect disabled=False.
        doc = fake_fs.collection("users").document(contrib_uid).get()
        assert doc.to_dict()["disabled"] is False
