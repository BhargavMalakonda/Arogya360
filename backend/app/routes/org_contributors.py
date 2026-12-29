"""
org_contributors.py
FastAPI router for hospital_admin contributor management.

Endpoints:
  POST /api/org/contributors          — create a contributor (enforces limit)
  GET  /api/org/contributors          — list own contributors
  PATCH /api/org/contributors/{uid}/status  — enable / disable a contributor

Security:
  All endpoints require role="hospital_admin" and are additionally gated
  by get_org_user(), which verifies:
    - The calling admin's Firestore user document is not disabled.
    - The admin's organisation (org_id from token) is active.
  org_id is ALWAYS taken from the verified token — never from the request.

Contributor limit enforcement:
  POST /api/org/contributors runs inside a Firestore transaction:
    1. Count current active contributors for this org.
    2. If count >= contributor_limit → HTTP 409.
    3. Otherwise create the Firebase Auth account + users doc atomically.
  The transaction prevents races where two simultaneous POSTs both pass the
  count check and both create a contributor.

Contributor account:
  Created with a random 32-character password that is never returned or
  logged — the contributor should access the account via password reset email.
"""

import logging
import secrets
import string
from datetime import datetime, timezone
from typing import Any

import firebase_admin.auth
import firebase_admin.firestore
from google.cloud.firestore_v1.base_query import FieldFilter
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.auth import get_org_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/org", tags=["org"])

_ALPHABET = string.ascii_letters + string.digits + string.punctuation.replace('"', "").replace("'", "").replace("\\", "")


# ── Helpers ────────────────────────────────────────────────────────────────────

def _db() -> Any:
    return firebase_admin.firestore.client()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _random_password(length: int = 32) -> str:
    return "".join(secrets.choice(_ALPHABET) for _ in range(length))


def _ts(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.isoformat()
    if hasattr(val, "ToDatetime"):
        return val.ToDatetime(tzinfo=timezone.utc).isoformat()
    if hasattr(val, "timestamp"):
        return datetime.fromtimestamp(val.timestamp(), tz=timezone.utc).isoformat()
    return str(val)


def _count_active_contributors(db: Any, org_id: str) -> int:
    """Return the number of non-disabled contributors for org_id."""
    docs = (
        db.collection("users")
        .where(filter=FieldFilter("role",     "==", "contributor"))
        .where(filter=FieldFilter("org_id",   "==", org_id))
        .where(filter=FieldFilter("disabled", "==", False))
        .get()
    )
    return len(docs)


# ── Request models ─────────────────────────────────────────────────────────────

class CreateContributorRequest(BaseModel):
    email:        str = Field(..., min_length=3, max_length=320)
    display_name: str = Field("", max_length=200)


class SetContributorStatusRequest(BaseModel):
    disabled: bool


# ── POST /api/org/contributors ────────────────────────────────────────────────

@router.post("/contributors", status_code=status.HTTP_201_CREATED)
async def create_contributor(
    body:         CreateContributorRequest,
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Create a contributor account for this organisation.

    Enforces the contributor limit inside a Firestore transaction:
    if active contributor count >= limit the request is rejected with HTTP 409.

    The contributor password is randomly generated and never stored,
    returned, or logged.
    """
    org_id = current_user["org_id"]
    db     = _db()
    now    = _now()

    # Fetch the limit from the organisations document.
    org_snap = db.collection("organisations").document(org_id).get()
    if not org_snap.exists:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Organisation not found.",
        )
    limit = org_snap.to_dict().get("contributor_limit", 5)

    # ── Transactional limit check + users doc creation ────────────────────────
    # We perform the count and document write in a transaction so two
    # simultaneous requests cannot both pass the limit check.

    # Create the Firebase Auth account BEFORE the transaction (Firebase Auth
    # has no transactional API).  If the transaction fails we delete the Auth
    # account to avoid orphans.
    password = _random_password()
    try:
        fb_user = firebase_admin.auth.create_user(
            email=body.email,
            password=password,
            display_name=body.display_name or body.email.split("@")[0],
        )
    except firebase_admin.auth.EmailAlreadyExistsError:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A Firebase Auth account already exists for {body.email}.",
        )
    except Exception as exc:
        logger.error("create_user failed for %s: %s", body.email, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create contributor account.",
        )
    finally:
        del password

    contributor_uid = fb_user.uid

    # Set claims immediately so the first token refresh picks them up.
    firebase_admin.auth.set_custom_user_claims(
        contributor_uid,
        {"role": "contributor", "org_id": org_id},
    )

    # Transactional: count + write users doc.
    transaction = db.transaction()

    @firebase_admin.firestore.transactional
    def _run(txn: Any) -> None:
        # Re-read the limit inside the transaction in case it changed.
        org_ref  = db.collection("organisations").document(org_id)
        org_data = org_ref.get(transaction=txn).to_dict() or {}
        current_limit = org_data.get("contributor_limit", 5)

        # Count active contributors inside the transaction.
        active_docs = (
            db.collection("users")
            .where(filter=FieldFilter("role",     "==", "contributor"))
            .where(filter=FieldFilter("org_id",   "==", org_id))
            .where(filter=FieldFilter("disabled", "==", False))
            .get(transaction=txn)
        )
        if len(active_docs) >= current_limit:
            raise _LimitExceeded(len(active_docs), current_limit)

        user_ref = db.collection("users").document(contributor_uid)
        txn.set(user_ref, {
            "uid":        contributor_uid,
            "email":      body.email,
            "name":       body.display_name or body.email.split("@")[0],
            "role":       "contributor",
            "org_id":     org_id,
            "disabled":   False,
            "created_at": now,
            "updated_at": now,
        })

    try:
        _run(transaction)
    except _LimitExceeded as exc:
        # Roll back: delete the Firebase Auth account we already created.
        try:
            firebase_admin.auth.delete_user(contributor_uid)
        except Exception as del_exc:
            logger.error(
                "Failed to clean up Auth account %s after limit rejection: %s",
                contributor_uid, del_exc,
            )
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                f"Contributor limit reached "
                f"({exc.current}/{exc.limit}). "
                "Contact your platform admin to increase the limit."
            ),
        )
    except Exception as exc:
        try:
            firebase_admin.auth.delete_user(contributor_uid)
        except Exception:
            pass
        logger.error("Transaction failed creating contributor %s: %s", body.email, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create contributor.",
        )

    logger.info(
        "Contributor created: uid=%s email=%s org_id=%s  by hospital_admin uid=%s",
        contributor_uid, body.email, org_id, current_user["uid"],
    )

    return {
        "uid":          contributor_uid,
        "email":        body.email,
        "display_name": body.display_name or body.email.split("@")[0],
        "org_id":       org_id,
        "disabled":     False,
        "note": (
            "Contributor password was randomly generated and never stored. "
            "Send them a password reset email."
        ),
    }


# ── GET /api/org/contributors ─────────────────────────────────────────────────

@router.get("/contributors")
async def list_contributors(
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    List all contributors (active and disabled) for this organisation.
    org_id is taken from the verified token — the admin cannot see another
    organisation's contributors.
    """
    org_id = current_user["org_id"]
    db     = _db()

    docs = (
        db.collection("users")
        .where(filter=FieldFilter("role",   "==", "contributor"))
        .where(filter=FieldFilter("org_id", "==", org_id))
        .order_by("created_at")
        .get()
    )

    contributors = []
    for doc in docs:
        data = doc.to_dict()
        contributors.append({
            "uid":          data.get("uid", doc.id),
            "email":        data.get("email", ""),
            "name":         data.get("name", ""),
            "disabled":     data.get("disabled", False),
            "created_at":   _ts(data.get("created_at")),
        })

    return {
        "contributors": contributors,
        "count":        len(contributors),
        "org_id":       org_id,
    }


# ── PATCH /api/org/contributors/{uid}/status ─────────────────────────────────

@router.patch("/contributors/{contributor_uid}/status")
async def set_contributor_status(
    contributor_uid: str,
    body:            SetContributorStatusRequest,
    current_user:    dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Enable or disable a contributor.

    Re-enabling (disabled=False) enforces the contributor limit inside a
    Firestore transaction — the same transaction-based count used by the
    create endpoint — so a re-enable cannot exceed the limit any more than
    a fresh creation can.

    The admin can only manage contributors in their own organisation.
    Attempting to modify a contributor from a different org returns HTTP 404
    (not 403, to avoid leaking existence of other orgs' accounts).
    """
    org_id = current_user["org_id"]
    db     = _db()

    user_ref  = db.collection("users").document(contributor_uid)
    user_snap = user_ref.get()

    if not user_snap.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contributor not found.")

    data = user_snap.to_dict()

    # Org isolation: treat wrong-org or non-contributor as not found.
    if data.get("org_id") != org_id or data.get("role") != "contributor":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contributor not found.")

    if not body.disabled:
        # Re-enabling: enforce the limit inside a transaction, then
        # re-enable the Firebase Auth account so the user can sign in.
        transaction = db.transaction()

        @firebase_admin.firestore.transactional
        def _run_enable(txn: Any) -> None:
            org_ref   = db.collection("organisations").document(org_id)
            org_data  = org_ref.get(transaction=txn).to_dict() or {}
            limit     = org_data.get("contributor_limit", 5)

            # Count active contributors through the transaction object.
            active_docs = (
                db.collection("users")
                .where(filter=FieldFilter("role",     "==", "contributor"))
                .where(filter=FieldFilter("org_id",   "==", org_id))
                .where(filter=FieldFilter("disabled", "==", False))
                .get(transaction=txn)
            )
            if len(active_docs) >= limit:
                raise _LimitExceeded(len(active_docs), limit)

            txn.update(user_ref, {"disabled": False, "updated_at": _now()})

        try:
            _run_enable(transaction)
        except _LimitExceeded as exc:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    f"Cannot re-enable: contributor limit already reached "
                    f"({exc.current}/{exc.limit}). "
                    "Contact your platform admin to increase the limit."
                ),
            )
        except Exception as exc:
            logger.error(
                "Transaction failed enabling contributor %s: %s",
                contributor_uid, exc,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to enable contributor.",
            )

        # Re-enable the Firebase Auth account so the user can sign in again.
        try:
            firebase_admin.auth.update_user(contributor_uid, disabled=False)
        except Exception as exc:
            # Firestore is already updated; log the Auth failure but don't
            # surface it as a server error — the admin can retry.
            logger.error(
                "Failed to re-enable Firebase Auth account %s: %s",
                contributor_uid, exc,
            )

    else:
        # Disabling: update Firestore, disable the Auth account, and revoke
        # all existing refresh tokens so active sessions are terminated.
        user_ref.update({"disabled": True, "updated_at": _now()})

        try:
            firebase_admin.auth.update_user(contributor_uid, disabled=True)
        except Exception as exc:
            logger.error(
                "Failed to disable Firebase Auth account %s: %s",
                contributor_uid, exc,
            )

        try:
            firebase_admin.auth.revoke_refresh_tokens(contributor_uid)
        except Exception as exc:
            logger.error(
                "Failed to revoke refresh tokens for %s: %s",
                contributor_uid, exc,
            )

    logger.info(
        "Contributor %s disabled=%s set by hospital_admin uid=%s org_id=%s",
        contributor_uid, body.disabled, current_user["uid"], org_id,
    )

    return {
        "uid":      contributor_uid,
        "disabled": body.disabled,
        "org_id":   org_id,
    }


# ── Internal sentinel ─────────────────────────────────────────────────────────

class _LimitExceeded(Exception):
    def __init__(self, current: int, limit: int) -> None:
        self.current = current
        self.limit   = limit
        super().__init__(f"Limit exceeded: {current}/{limit}")
