"""
conftest.py  –  in-process fakes for Firebase Auth and Firestore.

No real Firebase credentials are needed; no network calls are made.
"""

import sys
import types
import uuid
from collections import defaultdict
from typing import Any

import pytest


# ══════════════════════════════════════════════════════════════════════════════
# Fake FieldFilter
# ══════════════════════════════════════════════════════════════════════════════

class FakeFieldFilter:
    def __init__(self, field: str, op: str, value: Any):
        self.field = field
        self.op    = op
        self.value = value

    def matches(self, data: dict) -> bool:
        v = data.get(self.field)
        if self.op == "==":
            return v == self.value
        if self.op == "!=":
            return v != self.value
        if self.op == ">=":
            return v is not None and v >= self.value
        if self.op == "<":
            return v is not None and v < self.value
        return True


# ══════════════════════════════════════════════════════════════════════════════
# Fake Firestore
# ══════════════════════════════════════════════════════════════════════════════

class FakeQuery:
    def __init__(self, docs: list):
        self._docs    = docs
        self._filters = []
        self._order   = None
        self._limit_n = None

    def where(self, filter=None, **_):
        q = FakeQuery(self._docs)
        q._filters = self._filters + ([filter] if filter else [])
        q._order   = self._order
        q._limit_n = self._limit_n
        return q

    def order_by(self, field, direction="ASCENDING"):
        q = FakeQuery(self._docs)
        q._filters = self._filters
        q._order   = (field, direction)
        q._limit_n = self._limit_n
        return q

    def limit(self, n):
        q = FakeQuery(self._docs)
        q._filters = self._filters
        q._order   = self._order
        q._limit_n = n
        return q

    def get(self, transaction=None):
        results = []
        for doc_id, data in self._docs:
            if data is None:
                continue
            if all(f.matches(data) for f in self._filters):
                results.append(FakeDocSnapshot(doc_id, data))
        if self._order:
            field, direction = self._order
            reverse = direction == "DESCENDING"

            def _sort_key(d):
                v = d.to_dict().get(field)
                if v is None:
                    return (1, "")
                # Normalise to string so datetime and str values compare cleanly
                if hasattr(v, "isoformat"):
                    return (0, v.isoformat())
                return (0, str(v))

            results.sort(key=_sort_key, reverse=reverse)
        if self._limit_n is not None:
            results = results[: self._limit_n]
        return results


class FakeDocSnapshot:
    def __init__(self, doc_id: str, data):
        self.id     = doc_id
        self._data  = dict(data) if data is not None else None
        self.exists = data is not None

    def to_dict(self):
        return dict(self._data) if self._data else {}


class FakeDocRef:
    def __init__(self, store: dict, doc_id: str):
        self._store  = store
        self._doc_id = doc_id

    @property
    def id(self):
        return self._doc_id

    def get(self, transaction=None):
        return FakeDocSnapshot(self._doc_id, self._store.get(self._doc_id))

    def set(self, data: dict):
        self._store[self._doc_id] = dict(data)

    def update(self, data: dict):
        if self._store.get(self._doc_id) is None:
            self._store[self._doc_id] = {}
        self._store[self._doc_id].update(data)

    def delete(self):
        self._store.pop(self._doc_id, None)


class FakeCollectionRef:
    def __init__(self, store: dict):
        self._store = store

    def document(self, doc_id=None):
        if doc_id is None:
            doc_id = str(uuid.uuid4())
        return FakeDocRef(self._store, doc_id)

    def where(self, filter=None, **_):
        q = FakeQuery(list(self._store.items()))
        if filter:
            q = q.where(filter=filter)
        return q

    def order_by(self, field, direction="ASCENDING"):
        return FakeQuery(list(self._store.items())).order_by(field, direction)

    def get(self):
        return [FakeDocSnapshot(k, v) for k, v in self._store.items() if v is not None]


class FakeTransaction:
    """Minimal transaction: collects set/update ops, commits on _commit()."""
    def __init__(self):
        self._ops = []

    def set(self, ref, data):
        self._ops.append(("set", ref, dict(data)))

    def update(self, ref, data):
        self._ops.append(("update", ref, dict(data)))

    def _commit(self):
        for op, ref, data in self._ops:
            if op == "set":
                ref.set(data)
            elif op == "update":
                ref.update(data)
        self._ops.clear()


class FakeFirestoreClient:
    def __init__(self):
        self._data: dict[str, dict] = defaultdict(dict)

    def collection(self, name: str):
        return FakeCollectionRef(self._data[name])

    def transaction(self):
        return FakeTransaction()


# ══════════════════════════════════════════════════════════════════════════════
# Fake Firebase Auth
# ══════════════════════════════════════════════════════════════════════════════

class FakeAuthUser:
    def __init__(self, uid, email, display_name=""):
        self.uid          = uid
        self.email        = email
        self.display_name = display_name
        self.disabled     = False


class FakeFirebaseAuth:
    class EmailAlreadyExistsError(Exception): pass
    class UserNotFoundError(Exception):       pass
    class RevokedIdTokenError(Exception):     pass
    class ExpiredIdTokenError(Exception):     pass
    class InvalidIdTokenError(Exception):     pass

    def __init__(self):
        self._by_email  = {}
        self._by_uid    = {}
        self._claims    = {}
        self._tokens    = {}

    def register_token(self, raw: str, decoded: dict):
        self._tokens[raw] = decoded

    def create_user(self, email, password, display_name=""):
        if email in self._by_email:
            raise self.EmailAlreadyExistsError(email)
        uid  = str(uuid.uuid4())
        user = FakeAuthUser(uid, email, display_name)
        self._by_email[email] = user
        self._by_uid[uid]     = user
        return user

    def get_user_by_email(self, email):
        if email not in self._by_email:
            raise self.UserNotFoundError(email)
        return self._by_email[email]

    def delete_user(self, uid):
        user = self._by_uid.pop(uid, None)
        if user:
            self._by_email.pop(user.email, None)

    def set_custom_user_claims(self, uid, claims):
        self._claims[uid] = claims

    def update_user(self, uid, **kwargs):
        """Accept any update kwargs (disabled, display_name, etc.) — no-op in fake."""
        if uid not in self._by_uid:
            raise self.UserNotFoundError(uid)
        user = self._by_uid[uid]
        if "disabled" in kwargs:
            user.disabled = kwargs["disabled"]

    def revoke_refresh_tokens(self, uid):
        """No-op in fake — just check the uid exists."""
        if uid not in self._by_uid:
            raise self.UserNotFoundError(uid)

    def verify_id_token(self, token, check_revoked=False, clock_skew_seconds=0):
        if token not in self._tokens:
            raise self.InvalidIdTokenError(f"unknown: {token!r}")
        return dict(self._tokens[token])


# ══════════════════════════════════════════════════════════════════════════════
# Inject fakes into sys.modules before app code is imported
# ══════════════════════════════════════════════════════════════════════════════

# Build a minimal firebase_admin package tree so "import firebase_admin.auth"
# and "import firebase_admin.firestore" work without the real SDK.
_fake_auth = FakeFirebaseAuth()
_fake_fs   = FakeFirestoreClient()

# Shared state exposed to tests via conftest fixtures below.
_FAKE_AUTH = _fake_auth
_FAKE_FS   = _fake_fs


def _make_firebase_modules():
    fa = types.ModuleType("firebase_admin")
    fa._apps = {"[DEFAULT]": True}        # make initialize_firebase() skip

    # firebase_admin.credentials (no-op stub)
    fa_creds = types.ModuleType("firebase_admin.credentials")
    class _FakeCert:
        def __init__(self, *a, **kw): pass
    fa_creds.Certificate = _FakeCert
    fa.credentials = fa_creds
    sys.modules["firebase_admin.credentials"] = fa_creds

    # firebase_admin.auth
    fa_auth = types.ModuleType("firebase_admin.auth")
    fa_auth.EmailAlreadyExistsError = FakeFirebaseAuth.EmailAlreadyExistsError
    fa_auth.UserNotFoundError       = FakeFirebaseAuth.UserNotFoundError
    fa_auth.RevokedIdTokenError     = FakeFirebaseAuth.RevokedIdTokenError
    fa_auth.ExpiredIdTokenError     = FakeFirebaseAuth.ExpiredIdTokenError
    fa_auth.InvalidIdTokenError     = FakeFirebaseAuth.InvalidIdTokenError
    fa_auth.create_user             = _fake_auth.create_user
    fa_auth.get_user_by_email       = _fake_auth.get_user_by_email
    fa_auth.delete_user             = _fake_auth.delete_user
    fa_auth.set_custom_user_claims  = _fake_auth.set_custom_user_claims
    fa_auth.update_user             = _fake_auth.update_user
    fa_auth.revoke_refresh_tokens   = _fake_auth.revoke_refresh_tokens
    fa_auth.verify_id_token         = _fake_auth.verify_id_token
    fa.auth = fa_auth    # firebase_admin.firestore
    fa_fs = types.ModuleType("firebase_admin.firestore")
    fa_fs.client = lambda: _fake_fs

    def transactional(fn):
        """Decorator: call fn(txn), then commit the transaction."""
        def wrapper(txn, *args, **kwargs):
            result = fn(txn, *args, **kwargs)
            txn._commit()
            return result
        return wrapper

    fa_fs.transactional = transactional
    fa.firestore = fa_fs

    # google.cloud.firestore_v1.base_query.FieldFilter
    goog      = types.ModuleType("google")
    goog_cld  = types.ModuleType("google.cloud")
    goog_fs   = types.ModuleType("google.cloud.firestore_v1")
    goog_bq   = types.ModuleType("google.cloud.firestore_v1.base_query")
    goog_bq.FieldFilter = FakeFieldFilter
    goog_fs.base_query  = goog_bq

    # google.genai stub (used by triage_engine)
    goog_genai = types.ModuleType("google.genai")

    class _FakeGenaiTypes:
        class GenerateContentConfig:
            def __init__(self, **kw): pass

    goog_genai_types = types.ModuleType("google.genai.types")
    goog_genai_types.GenerateContentConfig = _FakeGenaiTypes.GenerateContentConfig

    class _FakeGenaiClient:
        def __init__(self, **kw): pass

    goog_genai.Client = _FakeGenaiClient
    goog_genai.types  = goog_genai_types

    goog.genai = goog_genai
    sys.modules.setdefault("google.genai",       goog_genai)
    sys.modules.setdefault("google.genai.types", goog_genai_types)

    goog.cloud     = goog_cld
    goog_cld.firestore_v1 = goog_fs

    sys.modules.setdefault("google",                             goog)
    sys.modules.setdefault("google.cloud",                       goog_cld)
    sys.modules.setdefault("google.cloud.firestore_v1",          goog_fs)
    sys.modules.setdefault("google.cloud.firestore_v1.base_query", goog_bq)

    sys.modules["firebase_admin"]           = fa
    sys.modules["firebase_admin.auth"]      = fa_auth
    sys.modules["firebase_admin.firestore"] = fa_fs

    # dotenv stub so load_dotenv() is a no-op
    dotenv = types.ModuleType("dotenv")
    dotenv.load_dotenv = lambda *a, **kw: None
    sys.modules.setdefault("dotenv", dotenv)

    return fa


_make_firebase_modules()

# Now safe to import the app.
import sys, os
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.main import app  # noqa: E402  (must come after fakes are injected)
from fastapi.testclient import TestClient


# ══════════════════════════════════════════════════════════════════════════════
# Session-scoped fixtures
# ══════════════════════════════════════════════════════════════════════════════

@pytest.fixture(scope="session")
def fake_auth() -> FakeFirebaseAuth:
    return _FAKE_AUTH


@pytest.fixture(scope="session")
def fake_fs() -> FakeFirestoreClient:
    return _FAKE_FS


@pytest.fixture(scope="session")
def client() -> TestClient:
    return TestClient(app, raise_server_exceptions=True)
