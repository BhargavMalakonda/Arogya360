"""
platform.py
FastAPI router for platform_admin hospital-management endpoints.

Endpoints:
  POST /api/platform/hospitals                     — create hospital + admin account
  GET  /api/platform/hospitals                     — list all hospitals with contributor counts
  PATCH /api/platform/hospitals/{org_id}/limit     — update contributor limit
  PATCH /api/platform/hospitals/{org_id}/status    — enable / disable a hospital

Security:
  All endpoints require role="platform_admin".

Hospital admin account:
  Created with a random 32-character password that is never returned or logged.
  The admin is expected to trigger a password reset email to gain access.

organisations collection schema:
  name              string    — hospital display name
  contributor_limit int       — max active contributors (default 5)
  active            bool      — whether the hospital is enabled
  created_at        datetime
  updated_at        datetime

users collection additions (for hospital_admin):
  role              "hospital_admin"
  org_id            str       — organisations/{id}
  disabled          bool      — False at creation
"""

import logging
import secrets
import string
from datetime import datetime, timezone
from typing import Any

import firebase_admin.auth
import firebase_admin.firestore
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field

from app.core.auth import require_role

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/platform", tags=["platform"])

_ALPHABET = string.ascii_letters + string.digits + string.punctuation.replace('"', "").replace("'", "").replace("\\", "")


# ── Helpers ────────────────────────────────────────────────────────────────────

def _db() -> Any:
    return firebase_admin.firestore.client()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _random_password(length: int = 32) -> str:
    return "".join(secrets.choice(_ALPHABET) for _ in range(length))


# ── Request models ─────────────────────────────────────────────────────────────

class CreateHospitalRequest(BaseModel):
    name:              str = Field(..., min_length=1, max_length=200,
                                   description="Hospital display name.")
    admin_email:       str = Field(..., min_length=3, max_length=320,
                                   description="Email for the hospital admin account.")
    admin_display_name: str = Field("", max_length=200,
                                    description="Optional display name for the admin.")
    contributor_limit: int = Field(default=5, ge=1, le=1000,
                                   description="Max active contributors (default 5).")


class SetLimitRequest(BaseModel):
    contributor_limit: int = Field(..., ge=1, le=1000)


class SetStatusRequest(BaseModel):
    active: bool


# ── POST /api/platform/hospitals ──────────────────────────────────────────────

@router.post("/hospitals", status_code=status.HTTP_201_CREATED)
async def create_hospital(
    body: CreateHospitalRequest,
    current_user: dict = Depends(require_role("platform_admin")),
) -> dict[str, Any]:
    """
    Create a new hospital organisation and its admin Firebase Auth account.

    The admin password is randomly generated and never stored, returned,
    or logged — the account should be accessed via password reset email.

    Returns the new org_id and admin uid; does NOT return the password.
    """
    db  = _db()
    now = _now()

    # 1. Create the organisations document first so we have an org_id.
    org_ref = db.collection("organisations").document()
    org_ref.set({
        "name":              body.name,
        "contributor_limit": body.contributor_limit,
        "active":            True,
        "created_at":        now,
        "updated_at":        now,
    })
    org_id = org_ref.id

    # 2. Create the Firebase Auth account with a random password.
    password = _random_password()
    try:
        user = firebase_admin.auth.create_user(
            email=body.admin_email,
            password=password,
            display_name=body.admin_display_name or body.name + " Admin",
        )
    except firebase_admin.auth.EmailAlreadyExistsError:
        # Roll back the org document we just created.
        org_ref.delete()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"A Firebase Auth account already exists for {body.admin_email}.",
        )
    except Exception as exc:
        org_ref.delete()
        logger.error("create_user failed for %s: %s", body.admin_email, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to create admin account.",
        )
    finally:
        # Ensure password is not referenced anywhere after this point.
        del password

    admin_uid = user.uid

    # 3. Set custom claims on the admin account.
    firebase_admin.auth.set_custom_user_claims(
        admin_uid,
        {"role": "hospital_admin", "org_id": org_id},
    )

    # 4. Write the users/{uid} Firestore profile.
    db.collection("users").document(admin_uid).set({
        "uid":          admin_uid,
        "email":        body.admin_email,
        "name":         body.admin_display_name or body.name + " Admin",
        "role":         "hospital_admin",
        "org_id":       org_id,
        "disabled":     False,
        "created_at":   now,
        "updated_at":   now,
    })

    logger.info(
        "Hospital created: org_id=%s name=%r  admin_uid=%s email=%s  by platform_admin uid=%s",
        org_id, body.name, admin_uid, body.admin_email, current_user["uid"],
    )

    return {
        "org_id":     org_id,
        "name":       body.name,
        "admin_uid":  admin_uid,
        "admin_email": body.admin_email,
        "contributor_limit": body.contributor_limit,
        "active":     True,
        "note": (
            "Admin password was randomly generated and never stored. "
            "Send the admin a password reset email so they can set their own."
        ),
    }


# ── GET /api/platform/hospitals ───────────────────────────────────────────────

@router.get("/hospitals")
async def list_hospitals(
    current_user: dict = Depends(require_role("platform_admin")),
) -> dict[str, Any]:
    """
    List all hospital organisations with current contributor counts and admin email.

    contributor_count = number of users/{uid} documents where
      role == "contributor" AND org_id == this org AND disabled == False.
    admin_email = email from the users/{uid} document where
      role == "hospital_admin" AND org_id == this org.
    """
    db = _db()
    from google.cloud.firestore_v1.base_query import FieldFilter

    org_docs = db.collection("organisations").order_by("created_at").get()

    # Fetch all dashboard users (hospital_admin + contributor) in one pass.
    all_dashboard_users = (
        db.collection("users")
        .where(filter=FieldFilter("org_id", "!=", ""))
        .get()
    )

    counts: dict[str, int]      = {}   # org_id → active contributor count
    admin_emails: dict[str, str] = {}  # org_id → admin email
    admin_uids: dict[str, str]   = {}  # org_id → admin uid

    for udoc in all_dashboard_users:
        udata = udoc.to_dict()
        oid   = udata.get("org_id", "")
        role  = udata.get("role", "")
        if not oid:
            continue
        if role == "contributor" and not udata.get("disabled", False):
            counts[oid] = counts.get(oid, 0) + 1
        elif role == "hospital_admin":
            admin_emails[oid] = udata.get("email", "")
            admin_uids[oid]   = udata.get("uid", udoc.id)

    hospitals = []
    for doc in org_docs:
        data = doc.to_dict()
        oid  = doc.id
        hospitals.append({
            "org_id":            oid,
            "name":              data.get("name", ""),
            "contributor_limit": data.get("contributor_limit", 5),
            "active":            data.get("active", False),
            "contributor_count": counts.get(oid, 0),
            "admin_email":       admin_emails.get(oid, ""),
            "admin_uid":         admin_uids.get(oid, ""),
            "created_at":        _ts(data.get("created_at")),
        })

    return {"hospitals": hospitals, "count": len(hospitals)}


# ── PATCH /api/platform/hospitals/{org_id}/limit ──────────────────────────────

@router.patch("/hospitals/{org_id}/limit")
async def set_contributor_limit(
    org_id: str,
    body:   SetLimitRequest,
    current_user: dict = Depends(require_role("platform_admin")),
) -> dict[str, Any]:
    """Update the contributor limit for a hospital."""
    db  = _db()
    ref = db.collection("organisations").document(org_id)
    if not ref.get().exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found.")

    ref.update({"contributor_limit": body.contributor_limit, "updated_at": _now()})
    logger.info("Org %s limit set to %d by uid=%s", org_id, body.contributor_limit, current_user["uid"])
    return {"org_id": org_id, "contributor_limit": body.contributor_limit}


# ── PATCH /api/platform/hospitals/{org_id}/status ─────────────────────────────

@router.patch("/hospitals/{org_id}/status")
async def set_hospital_status(
    org_id: str,
    body:   SetStatusRequest,
    current_user: dict = Depends(require_role("platform_admin")),
) -> dict[str, Any]:
    """Enable or disable a hospital organisation."""
    db  = _db()
    ref = db.collection("organisations").document(org_id)
    if not ref.get().exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Organisation not found.")

    ref.update({"active": body.active, "updated_at": _now()})
    logger.info("Org %s active=%s set by uid=%s", org_id, body.active, current_user["uid"])
    return {"org_id": org_id, "active": body.active}


# ── Timestamp helper ───────────────────────────────────────────────────────────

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
