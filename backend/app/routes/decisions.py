"""
decisions.py
FastAPI router for hospital_admin pincode investigation decisions.

Endpoints:
  POST /api/hotspots/{pincode}/decision  — record "Follow up" or "Dismissed"
  GET  /api/hotspots/{pincode}/decision  — read the most recent decision

Security:
  get_org_user("hospital_admin") — org_id from verified token only.
  Disabled admin or inactive org → 401.
  An admin can only write/read decisions for their own org.

Decision document (hotspot_decisions collection):
  pincode, org_id, decision ("Follow up" | "Dismissed"),
  note (optional, max 1000 chars), decided_by_uid, decided_at,
  period, category,
  status_at_decision ("Needs review" | "Not enough history" | "Below threshold"),
  snapshot: { current_reports, current_cases, previous_reports, previous_cases }

The backend rechecks the current hotspot status immediately before saving.
If the pincode is no longer "Needs review" (data has changed since the UI
last loaded), the write still proceeds — the saved status_at_decision will
reflect reality at the moment of saving, not at the moment the UI loaded.

GET returns only the most recent decision for this (org_id, pincode) pair,
so the UI can show it. It explicitly notes that it may not reflect the
current period's data.

Vocabulary rule: never use "outbreak" or "confirmed" in user-visible text.
"""

import logging
from datetime import datetime, timezone
from typing import Any, Literal

import firebase_admin.firestore
from fastapi import APIRouter, Depends, HTTPException, Query, status as http_status
from google.cloud.firestore_v1.base_query import FieldFilter
from pydantic import BaseModel, Field

from app.core.auth import get_org_user
from app.routes.hotspots import (
    VALID_PERIODS,
    VALID_CATEGORIES,
    _today_ist,
    _window_dates,
    _load_thresholds,
    _fetch_org_reports,
    _aggregate,
    _hotspot_status,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/hotspots", tags=["decisions"])

VALID_DECISIONS = {"Follow up", "Dismissed"}


def _db() -> Any:
    return firebase_admin.firestore.client()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _ts(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.isoformat()
    if hasattr(val, "ToDatetime"):
        return val.ToDatetime(tzinfo=timezone.utc).isoformat()
    if hasattr(val, "timestamp"):
        return datetime.fromtimestamp(val.timestamp(), tz=timezone.utc).isoformat()
    return str(val)


# ── Request model ──────────────────────────────────────────────────────────────

class DecisionRequest(BaseModel):
    decision: Literal["Follow up", "Dismissed"]
    note:     str = Field(default="", max_length=1000)
    period:   str = Field(default="7d",  description="7d | 14d | 30d")
    category: str = Field(default="all", description="all | respiratory | …")


# ── POST /api/hotspots/{pincode}/decision ─────────────────────────────────────

@router.post("/{pincode}/decision", status_code=http_status.HTTP_201_CREATED)
async def record_decision(
    pincode: str,
    body:    DecisionRequest,
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Record a Follow-up or Dismissed decision for a pincode.

    The backend:
      1. Validates the period and category.
      2. Loads the current hotspot data for this pincode (org-scoped).
      3. Rechecks the status (may differ from what the UI showed if data
         changed between page load and submission).
      4. Saves decision + snapshot to hotspot_decisions.
      5. Returns the saved document id plus the rechecked status.
    """
    if body.period not in VALID_PERIODS:
        raise HTTPException(
            status_code=http_status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"period must be one of: {', '.join(sorted(VALID_PERIODS))}.",
        )
    if body.category not in VALID_CATEGORIES:
        raise HTTPException(
            status_code=http_status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"category must be one of: {', '.join(sorted(VALID_CATEGORIES))}.",
        )

    org_id = current_user["org_id"]
    uid    = current_user["uid"]
    days   = VALID_PERIODS[body.period]
    today  = _today_ist()

    curr_start, curr_end, prev_start, prev_end = _window_dates(today, days)
    db = _db()

    # Recheck current status
    try:
        curr_docs = _fetch_org_reports(db, org_id, curr_start, curr_end, body.category)
        prev_docs = _fetch_org_reports(db, org_id, prev_start, prev_end, body.category)
    except RuntimeError as exc:
        logger.error("decisions recheck query failed: %s", exc)
        raise HTTPException(
            status_code=http_status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to recheck hotspot status.",
        )

    curr_agg = _aggregate(curr_docs)
    prev_agg = _aggregate(prev_docs)
    thresholds = _load_thresholds(db, org_id)

    pin_curr = curr_agg.get(pincode, {})
    pin_prev = prev_agg.get(pincode, {})

    curr_reports  = pin_curr.get("report_count", 0)
    curr_cases    = pin_curr.get("case_count", 0)
    curr_contribs = len(pin_curr.get("contributors", set()))
    prev_reports  = pin_prev.get("report_count", 0)
    prev_cases    = pin_prev.get("case_count", 0)

    status_at_decision = _hotspot_status(curr_reports, prev_reports, curr_contribs, thresholds)

    now = _now()
    doc_ref = db.collection("hotspot_decisions").document()
    doc_ref.set({
        "pincode":             pincode,
        "org_id":              org_id,
        "decision":            body.decision,
        "note":                body.note.strip(),
        "decided_by_uid":      uid,
        "decided_at":          now,
        "period":              body.period,
        "category":            body.category,
        "status_at_decision":  status_at_decision,
        "snapshot": {
            "current_reports":  curr_reports,
            "current_cases":    curr_cases,
            "previous_reports": prev_reports,
            "previous_cases":   prev_cases,
        },
    })

    logger.info(
        "Decision %s for pincode=%s org=%s by uid=%s status_at=%s",
        body.decision, pincode, org_id, uid, status_at_decision,
    )

    return {
        "decision_id":        doc_ref.id,
        "pincode":            pincode,
        "org_id":             org_id,
        "decision":           body.decision,
        "status_at_decision": status_at_decision,
        "decided_at":         now.isoformat(),
    }


# ── GET /api/hotspots/{pincode}/decision ──────────────────────────────────────

@router.get("/{pincode}/decision")
async def get_latest_decision(
    pincode: str,
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Return the most recent decision for this (org_id, pincode) pair.

    Returns 404 if no decision exists yet.

    The response includes a warning that the decision may not reflect
    the current period's data — the caller must render this clearly.
    """
    org_id = current_user["org_id"]
    db     = _db()

    try:
        docs = (
            db.collection("hotspot_decisions")
            .where(filter=FieldFilter("org_id",  "==", org_id))
            .where(filter=FieldFilter("pincode", "==", pincode))
            .order_by("decided_at", direction="DESCENDING")
            .limit(1)
            .get()
        )
    except Exception as exc:
        logger.error("get_latest_decision query failed: %s", exc)
        raise HTTPException(
            status_code=http_status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to retrieve decision.",
        )

    if not docs:
        raise HTTPException(
            status_code=http_status.HTTP_404_NOT_FOUND,
            detail="No decision recorded for this pincode.",
        )

    doc  = docs[0].to_dict()
    snap = doc.get("snapshot", {})

    return {
        "decision_id":        docs[0].id,
        "pincode":            doc.get("pincode", ""),
        "org_id":             doc.get("org_id", ""),
        "decision":           doc.get("decision", ""),
        "note":               doc.get("note", ""),
        "status_at_decision": doc.get("status_at_decision", ""),
        "period":             doc.get("period", ""),
        "category":           doc.get("category", ""),
        "decided_at":         _ts(doc.get("decided_at")),
        "snapshot":           snap,
        "warning": (
            "This decision was recorded on a previous data snapshot. "
            "It does not reflect the current period's data."
        ),
    }
