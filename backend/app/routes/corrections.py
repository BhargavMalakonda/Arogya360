"""
corrections.py
FastAPI router for the flag → correction workflow.

Endpoints:
  POST /api/corrections/flag     — hospital_admin: flag a report in own org
  POST /api/corrections/respond  — contributor: respond to a flag on own report

Status transitions:
  active  → flagged   (/flag)
  flagged → corrected (/respond, response="corrected")
  flagged → confirmed (/respond, response="confirmed")

Security:
  - /flag uses get_org_user("hospital_admin"):
      * Disabled admin or inactive org → 401.
      * org_id from token only.
      * Report must belong to the same org_id → 404 if not (avoids leaking existence).
  - /respond uses get_org_user("contributor"):
      * Disabled contributor or inactive org → 401.
      * uploader_uid on the report must equal calling user's uid → 403.
      * org_id on the report must equal calling user's org_id → 403.
"""

import logging
from datetime import datetime, timezone
from typing import Any, Literal

import firebase_admin.firestore
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator
from google.cloud.firestore_v1.base_query import FieldFilter

from app.core.auth import get_org_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/corrections", tags=["corrections"])


def _db() -> Any:
    return firebase_admin.firestore.client()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _get_report(db: Any, report_id: str) -> tuple[Any, dict[str, Any]]:
    ref  = db.collection("health_reports").document(report_id)
    snap = ref.get()
    if not snap.exists:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")
    return ref, snap.to_dict()


# ── Request models ─────────────────────────────────────────────────────────────

class FlagRequest(BaseModel):
    report_id: str = Field(..., min_length=1, max_length=128)
    reason:    str = Field(..., min_length=1, max_length=200)
    message:   str = Field(..., min_length=1, max_length=1000)


class RespondRequest(BaseModel):
    report_id:      str = Field(..., min_length=1, max_length=128)
    response:       Literal["corrected", "confirmed"]
    new_case_count: int | None = Field(default=None, ge=1)

    @field_validator("new_case_count", mode="after")
    @classmethod
    def validate_count(cls, v, info):
        if info.data.get("response") == "corrected" and v is None:
            raise ValueError("new_case_count is required when response is 'corrected'.")
        if info.data.get("response") == "confirmed" and v is not None:
            raise ValueError("new_case_count must not be provided when response is 'confirmed'.")
        return v


# ── POST /api/corrections/flag ─────────────────────────────────────────────────

@router.post("/flag", status_code=status.HTTP_201_CREATED)
async def flag_report(
    body: FlagRequest,
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Hospital admin flags a report for contributor review.

    The report must belong to the calling admin's own organisation.
    Returns 404 (not 403) for reports from other orgs to avoid leaking existence.
    """
    db     = _db()
    uid    = current_user["uid"]
    org_id = current_user["org_id"]

    ref, doc = _get_report(db, body.report_id)

    # Org isolation: treat another org's report as not found.
    if doc.get("org_id") != org_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Report not found.")

    current_status = doc.get("status", "")
    if current_status != "active":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Only active reports can be flagged. Current status: '{current_status}'.",
        )

    now = _now()

    flag_ref = db.collection("health_report_flags").document()
    flag_ref.set({
        "report_id":      body.report_id,
        "flagged_by_uid": uid,
        "org_id":         org_id,
        "reason":         body.reason,
        "message":        body.message,
        "created_at":     now,
    })

    ref.update({"status": "flagged", "updated_at": now})

    logger.info(
        "Report %s flagged by hospital_admin uid=%s org_id=%s flag_id=%s",
        body.report_id, uid, org_id, flag_ref.id,
    )

    return {"flag_id": flag_ref.id, "report_id": body.report_id, "status": "flagged"}


# ── POST /api/corrections/respond ─────────────────────────────────────────────

@router.post("/respond", status_code=status.HTTP_200_OK)
async def respond_to_flag(
    body: RespondRequest,
    current_user: dict = Depends(get_org_user("contributor")),
) -> dict[str, Any]:
    """
    Contributor responds to a flag on their own report.

    Checks:
      1. report.uploader_uid == calling uid    (ownership)
      2. report.org_id == calling user's org_id (org membership)
      3. report.status == "flagged"
    """
    db     = _db()
    uid    = current_user["uid"]
    org_id = current_user["org_id"]

    ref, doc = _get_report(db, body.report_id)

    # Ownership check
    if doc.get("uploader_uid") != uid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only respond to flags on your own reports.",
        )

    # Org check — belt-and-suspenders; org_id on report must match token
    if doc.get("org_id") != org_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Report does not belong to your organisation.",
        )

    current_status = doc.get("status", "")
    if current_status != "flagged":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Only flagged reports can be responded to. Current status: '{current_status}'.",
        )

    now = _now()

    # Find the most recent flag document for this report.
    flag_docs = (
        db.collection("health_report_flags")
        .where(filter=FieldFilter("report_id", "==", body.report_id))
        .order_by("created_at", direction="DESCENDING")
        .limit(1)
        .get()
    )
    flag_id = flag_docs[0].id if flag_docs else None

    correction_data: dict[str, Any] = {
        "report_id":            body.report_id,
        "flag_id":              flag_id,
        "contributor_response": body.response,
        "corrected_case_count": body.new_case_count,
        "uploader_uid":         uid,
        "org_id":               org_id,
        "responded_at":         now,
    }
    correction_ref = db.collection("health_report_corrections").document()
    correction_ref.set(correction_data)

    update_fields: dict[str, Any] = {"status": body.response, "updated_at": now}
    if body.response == "corrected":
        update_fields["case_count"] = body.new_case_count

    ref.update(update_fields)

    logger.info(
        "Report %s responded by contributor uid=%s org_id=%s response=%s correction_id=%s",
        body.report_id, uid, org_id, body.response, correction_ref.id,
    )

    return {
        "correction_id": correction_ref.id,
        "report_id":     body.report_id,
        "response":      body.response,
        "status":        body.response,
        "case_count":    body.new_case_count if body.response == "corrected"
                         else doc.get("case_count"),
    }
