"""
investigate.py
FastAPI router for hospital_admin pincode investigation.

Endpoints:
  GET /api/hotspots/{pincode}/investigate  — full pincode breakdown

Security:
  get_org_user("hospital_admin") — org_id from verified token only.
  Disabled admin or inactive org → 401.
  Reads health_reports for this org only; never touches assessments.
  Returns 404 for a pincode that has no reports for this org (avoids leaking
  whether another org has data there).

Window logic:
  Identical to hotspots.py — uses reported_date in IST, same _window_dates
  helper.  The period and category query params are accepted so the
  investigation view always matches the hotspot list that triggered it.

Response per pincode:
  Both-period report and case counts
  Category breakdown (current window, counting statuses only)
  Daily trend — report count per IST calendar day in the current window
  Urgent referral counts (current window, counting statuses only)
  Flagged count (current window)
  Report list — fields safe to show: reported_date, category, case_count,
                urgent_referral, status, id (Firestore doc id for flagging)
                uploader_uid is NEVER returned.
"""

import logging
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any

import firebase_admin.firestore
from fastapi import APIRouter, Depends, HTTPException, Query, status
from google.cloud.firestore_v1.base_query import FieldFilter

from app.core.auth import get_org_user
from app.routes.hotspots import (
    COUNTING_STATUSES,
    VALID_CATEGORIES,
    VALID_PERIODS,
    _window_dates,
    _today_ist,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/hotspots", tags=["investigate"])

ALL_CATEGORIES = ["respiratory", "cardiovascular", "metabolic", "general"]


def _db() -> Any:
    return firebase_admin.firestore.client()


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


def _fetch_pincode_org_docs(
    db: Any,
    org_id: str,
    pincode: str,
    date_start: str,
    date_end: str,
    category: str,
) -> list[dict[str, Any]]:
    """
    Fetch health_reports for (org_id, pincode) in [date_start, date_end) by reported_date.
    Returns raw dicts including '_id' (Firestore document id).
    Raises RuntimeError on Firestore failure.

    Index: org_id ASC + reported_date ASC  (+ category ASC when filtered)
    """
    coll = db.collection("health_reports")
    q = (
        coll
        .where(filter=FieldFilter("org_id",        "==", org_id))
        .where(filter=FieldFilter("pincode",        "==", pincode))
        .where(filter=FieldFilter("reported_date",  ">=", date_start))
        .where(filter=FieldFilter("reported_date",  "<",  date_end))
    )
    if category != "all":
        q = q.where(filter=FieldFilter("category", "==", category))

    try:
        docs = q.get()
    except Exception as exc:
        raise RuntimeError(
            f"Firestore query failed (org={org_id} pincode={pincode} "
            f"reported_date=[{date_start},{date_end}) category={category}): {exc}"
        )

    result = []
    for d in docs:
        row = d.to_dict()
        row["_id"] = d.id
        result.append(row)
    return result


# ── GET /api/hotspots/{pincode}/investigate ────────────────────────────────────

@router.get("/{pincode}/investigate")
async def investigate_pincode(
    pincode:  str,
    period:   str = Query(default="7d",  description="7d | 14d | 30d"),
    category: str = Query(default="all", description="all | respiratory | cardiovascular | metabolic | general"),
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Full investigation view for a single pincode in this organisation.

    Returns:
    {
      "pincode":          "600001",
      "org_id":           "...",
      "period":           "7d",
      "category":         "all",
      "current_start":    "2026-12-23",
      "current_end":      "2026-12-29",
      "previous_start":   "2026-12-16",
      "previous_end":     "2026-12-22",
      "current_reports":  12,
      "current_cases":    48,
      "previous_reports": 7,
      "previous_cases":   21,
      "flagged_count":    1,
      "category_breakdown": { "respiratory": 6, "general": 4, … },
      "daily_trend": [
        { "date": "2026-12-23", "reports": 2 },
        …
      ],
      "urgent_referral": { "yes": 3, "no": 7, "not_assessed": 2 },
      "reports": [
        {
          "id":               "docId",
          "reported_date":    "2026-12-25",
          "category":         "respiratory",
          "case_count":       4,
          "urgent_referral":  "yes",
          "status":           "active"
        }
      ]
    }

    Returns 404 if no reports exist for this pincode in this organisation.
    """
    if period not in VALID_PERIODS:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"period must be one of: {', '.join(sorted(VALID_PERIODS))}.",
        )
    if category not in VALID_CATEGORIES:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"category must be one of: {', '.join(sorted(VALID_CATEGORIES))}.",
        )

    org_id = current_user["org_id"]
    days   = VALID_PERIODS[period]
    today  = _today_ist()

    curr_start, curr_end, prev_start, prev_end = _window_dates(today, days)

    db = _db()

    try:
        curr_docs = _fetch_pincode_org_docs(db, org_id, pincode, curr_start, curr_end, category)
    except RuntimeError as exc:
        logger.error("investigate current query failed: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to load current-period data.")

    try:
        prev_docs = _fetch_pincode_org_docs(db, org_id, pincode, prev_start, prev_end, category)
    except RuntimeError as exc:
        logger.error("investigate previous query failed: %s", exc)
        raise HTTPException(status_code=500, detail="Failed to load previous-period data.")

    # Return 404 if no data at all for this pincode in this org
    if not curr_docs and not prev_docs:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No reports found for this pincode in your organisation.",
        )

    # ── Aggregate current window ───────────────────────────────────────────
    curr_reports  = 0
    curr_cases    = 0
    flagged_count = 0
    cat_breakdown = {c: 0 for c in ALL_CATEGORIES}
    daily: dict[str, int] = {}
    urgent = {"yes": 0, "no": 0, "not_assessed": 0}
    report_list = []

    for doc in curr_docs:
        s   = doc.get("status", "active")
        cnt = int(doc.get("case_count") or 0)
        cat = doc.get("category", "general")
        ref = doc.get("urgent_referral", "not_assessed")
        rd  = doc.get("reported_date", "")

        if s == "flagged":
            flagged_count += 1
        elif s in COUNTING_STATUSES:
            curr_reports += 1
            curr_cases   += cnt
            if cat in cat_breakdown:
                cat_breakdown[cat] += cnt
            daily[rd] = daily.get(rd, 0) + 1
            if ref == "yes":
                urgent["yes"] += 1
            elif ref == "no":
                urgent["no"] += 1
            else:
                urgent["not_assessed"] += 1

        # Include flagged reports in the report list so the admin can see them
        report_list.append({
            "id":              doc.get("_id", ""),
            "reported_date":   rd,
            "category":        cat,
            "case_count":      cnt,
            "urgent_referral": ref,
            "status":          s,
        })

    # ── Aggregate previous window ──────────────────────────────────────────
    prev_reports = 0
    prev_cases   = 0
    for doc in prev_docs:
        s   = doc.get("status", "active")
        cnt = int(doc.get("case_count") or 0)
        if s in COUNTING_STATUSES:
            prev_reports += 1
            prev_cases   += cnt

    # ── Build daily trend (all days in current window, 0 for missing) ─────
    curr_start_dt = date.fromisoformat(curr_start)
    # curr_end is exclusive (today+1), so last day is today
    curr_end_dt   = date.fromisoformat(curr_end) - timedelta(days=1)
    daily_trend = []
    d = curr_start_dt
    while d <= curr_end_dt:
        daily_trend.append({"date": d.isoformat(), "reports": daily.get(d.isoformat(), 0)})
        d += timedelta(days=1)

    # Sort report list newest-first
    report_list.sort(key=lambda r: r.get("reported_date", ""), reverse=True)

    return {
        "pincode":          pincode,
        "org_id":           org_id,
        "period":           period,
        "category":         category,
        "current_start":    curr_start,
        "current_end":      curr_end,
        "previous_start":   prev_start,
        "previous_end":     prev_end,
        "current_reports":  curr_reports,
        "current_cases":    curr_cases,
        "previous_reports": prev_reports,
        "previous_cases":   prev_cases,
        "flagged_count":    flagged_count,
        "category_breakdown": cat_breakdown,
        "daily_trend":      daily_trend,
        "urgent_referral":  urgent,
        "reports":          report_list,
    }
