"""
reports.py
FastAPI router for health-report submissions and listing.

Endpoints:
  POST /api/reports              — contributor: create a submission
  GET  /api/reports              — contributor: list own submissions
  GET  /api/reports/org          — hospital_admin: list own org's reports

Security model:
  - POST/GET /api/reports use get_org_user("contributor"):
      * org_id taken from verified token only.
      * Disabled contributors or inactive hospitals get 401.
  - GET /api/reports/org uses get_org_user("hospital_admin"):
      * Returns only reports where org_id == token's org_id.

Field changes from previous version:
  - esi_level removed; replaced by urgent_referral ("yes"|"no"|"not_assessed").
  - org_id stored on every report document (from token, never from client).

Idempotency:
  Scoped to (client_report_id, uploader_uid, org_id) so a UUID collision across
  different users or hospitals is structurally impossible.
"""

import logging
import re
from datetime import datetime, timezone
from typing import Any, Literal

import firebase_admin.firestore
from fastapi import APIRouter, Depends, HTTPException, Query, status
from google.cloud.firestore_v1.base_query import FieldFilter
from pydantic import BaseModel, Field, field_validator

from app.core.auth import get_org_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/reports", tags=["reports"])

VALID_CATEGORIES      = {"respiratory", "cardiovascular", "metabolic", "general"}
VALID_URGENT_REFERRAL = {"yes", "no", "not_assessed"}
PINCODE_RE            = re.compile(r"^\d{6}$")


# ── Request model ──────────────────────────────────────────────────────────────

class CreateReportRequest(BaseModel):
    client_report_id: str = Field(..., min_length=1, max_length=128)
    pincode:          str = Field(...)
    category:         str = Field(...)
    urgent_referral:  str = Field(
        default="not_assessed",
        description="yes | no | not_assessed",
    )
    reported_date:    str = Field(...)
    mode:             Literal["individual", "bulk"]
    case_count:       int = Field(..., ge=1)

    @field_validator("pincode")
    @classmethod
    def validate_pincode(cls, v: str) -> str:
        if not PINCODE_RE.match(v):
            raise ValueError("pincode must be exactly 6 digits.")
        return v

    @field_validator("category")
    @classmethod
    def validate_category(cls, v: str) -> str:
        if v not in VALID_CATEGORIES:
            raise ValueError(
                f"category must be one of: {', '.join(sorted(VALID_CATEGORIES))}."
            )
        return v

    @field_validator("urgent_referral")
    @classmethod
    def validate_urgent_referral(cls, v: str) -> str:
        if v not in VALID_URGENT_REFERRAL:
            raise ValueError(
                "urgent_referral must be yes, no, or not_assessed."
            )
        return v

    @field_validator("reported_date")
    @classmethod
    def validate_reported_date(cls, v: str) -> str:
        try:
            datetime.fromisoformat(v)
        except ValueError:
            raise ValueError("reported_date must be a valid ISO-8601 date string.")
        return v


# ── Helpers ────────────────────────────────────────────────────────────────────

def _db() -> Any:
    return firebase_admin.firestore.client()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _get_user_profile(uid: str) -> dict[str, str]:
    """
    Fetch display name from users/{uid}.
    org_id is taken from the verified token, not from Firestore.
    """
    try:
        doc = _db().collection("users").document(uid).get()
        if doc.exists:
            data = doc.to_dict()
            return {"name": data.get("name", "")}
    except Exception as exc:
        logger.error("Failed to fetch user profile for uid=%s: %s", uid, exc)
    return {"name": ""}


def _ts(val: Any) -> str | None:
    if val is None:
        return None
    if hasattr(val, "isoformat"):
        return val.isoformat()
    if hasattr(val, "ToDatetime"):
        return val.ToDatetime(tzinfo=timezone.utc).isoformat()
    return str(val)


def _doc_to_response(doc_id: str, data: dict[str, Any]) -> dict[str, Any]:
    return {
        "id":               doc_id,
        "client_report_id": data.get("client_report_id", ""),
        "pincode":          data.get("pincode", ""),
        "category":         data.get("category", ""),
        "urgent_referral":  data.get("urgent_referral", "not_assessed"),
        "case_count":       data.get("case_count"),
        "reported_date":    data.get("reported_date", ""),
        "mode":             data.get("mode", ""),
        "org_id":           data.get("org_id", ""),
        "uploader_uid":     data.get("uploader_uid", ""),
        "uploader_name":    data.get("uploader_name", ""),
        "status":           data.get("status", "active"),
        "created_at":       _ts(data.get("created_at")),
        "updated_at":       _ts(data.get("updated_at")),
    }


# ── POST /api/reports ──────────────────────────────────────────────────────────

@router.post("", status_code=status.HTTP_201_CREATED)
async def create_report(
    body: CreateReportRequest,
    current_user: dict = Depends(get_org_user("contributor")),
) -> dict[str, Any]:
    """
    Create a health-report submission.

    Idempotent: (client_report_id, uploader_uid, org_id) triple prevents
    cross-user and cross-hospital collisions.

    org_id, uploader_uid, uploader_name — always server-side from token/Firestore.
    """
    uid    = current_user["uid"]
    org_id = current_user["org_id"]
    db     = _db()

    # Idempotency check scoped to (client_report_id, uploader_uid, org_id).
    existing = (
        db.collection("health_reports")
        .where(filter=FieldFilter("uploader_uid",     "==", uid))
        .where(filter=FieldFilter("org_id",           "==", org_id))
        .where(filter=FieldFilter("client_report_id", "==", body.client_report_id))
        .limit(1)
        .get()
    )
    if existing:
        doc = existing[0]
        logger.info(
            "Idempotent return for client_report_id=%s uid=%s org_id=%s",
            body.client_report_id, uid, org_id,
        )
        from fastapi.responses import JSONResponse
        return JSONResponse(
            status_code=status.HTTP_200_OK,
            content=_doc_to_response(doc.id, doc.to_dict()),
        )

    profile = _get_user_profile(uid)
    now     = _now()

    doc_data: dict[str, Any] = {
        "client_report_id": body.client_report_id,
        "pincode":          body.pincode,
        "category":         body.category,
        "urgent_referral":  body.urgent_referral,
        "case_count":       body.case_count,
        "reported_date":    body.reported_date,
        "mode":             body.mode,
        # Server-enforced — never from client
        "org_id":           org_id,
        "uploader_uid":     uid,
        "uploader_name":    profile["name"],
        "status":           "active",
        "created_at":       now,
        "updated_at":       now,
    }

    ref = db.collection("health_reports").document()
    ref.set(doc_data)

    logger.info(
        "health_reports/%s created by uid=%s org_id=%s client_report_id=%s",
        ref.id, uid, org_id, body.client_report_id,
    )
    return _doc_to_response(ref.id, doc_data)


# ── GET /api/reports — contributor sees only their own ────────────────────────

@router.get("", response_model=None)
async def list_reports(
    current_user: dict = Depends(get_org_user("contributor")),
) -> dict[str, Any]:
    """
    Returns the calling contributor's own submissions, newest first.
    Scoped to uploader_uid AND org_id from the token.
    """
    uid    = current_user["uid"]
    org_id = current_user["org_id"]
    db     = _db()

    try:
        docs = (
            db.collection("health_reports")
            .where(filter=FieldFilter("uploader_uid", "==", uid))
            .where(filter=FieldFilter("org_id",       "==", org_id))
            .order_by("created_at", direction="DESCENDING")
            .get()
        )
    except Exception as exc:
        logger.error("list_reports query failed for uid=%s: %s", uid, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve submissions.",
        )

    return {
        "reports": [_doc_to_response(d.id, d.to_dict()) for d in docs],
        "count":   len(docs),
    }


# ── GET /api/reports/org — hospital_admin sees own org only ──────────────────

@router.get("/org", response_model=None)
async def list_org_reports(
    category: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Returns all reports for the admin's organisation, newest first.
    org_id is always from the verified token — the admin cannot query another org.

    Optional filters:
      category  — respiratory | cardiovascular | metabolic | general
      status    — active | flagged | corrected | confirmed
    """
    org_id = current_user["org_id"]
    db     = _db()

    try:
        q = (
            db.collection("health_reports")
            .where(filter=FieldFilter("org_id", "==", org_id))
        )
        if category and category in VALID_CATEGORIES:
            q = q.where(filter=FieldFilter("category", "==", category))
        if status_filter:
            q = q.where(filter=FieldFilter("status", "==", status_filter))

        docs = q.order_by("created_at", direction="DESCENDING").get()
    except Exception as exc:
        logger.error("list_org_reports query failed for org_id=%s: %s", org_id, exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve reports.",
        )

    return {
        "reports": [_doc_to_response(d.id, d.to_dict()) for d in docs],
        "count":   len(docs),
        "org_id":  org_id,
    }
