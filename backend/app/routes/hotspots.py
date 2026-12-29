"""
hotspots.py
FastAPI router for hospital_admin hotspot aggregation.

Endpoint:
  GET /api/hotspots  — hospital_admin only

Security:
  get_org_user("hospital_admin") — org_id from verified token only.
  Disabled admin or inactive org → 401.
  Reads health_reports for this org only; never touches assessments.

Filters:
  period   7d | 14d | 30d   (default 7d)
  category all | respiratory | cardiovascular | metabolic | general

Window logic:
  All date boundaries are computed in India Standard Time (UTC+5:30).
  "Today" in IST is the anchor; each period is N full calendar days.

  current  window : [today - N days, today)   i.e. the last N IST calendar days
  previous window : [today - 2N days, today - N days)

  Comparison uses reported_date (ISO date string "YYYY-MM-DD"), not
  created_at, so a report submitted late is counted in the period it covers.

Counting rules:
  Statuses active, corrected, confirmed → counted in report and case totals.
  Status  flagged                       → counted separately; excluded from totals.
  (This matches the plan: "all statuses except flagged count in totals;
   flagged shown separately.")

Per-pincode response includes:
  current_reports, current_cases, current_contributors (distinct uploaders)
  previous_reports, previous_cases
  urgent_referral_yes, urgent_referral_no, urgent_referral_not_assessed
    (counted from CURRENT window totals-eligible reports only)
  flagged_count  (from CURRENT window)
  status         "Needs review" | "Not enough history" | "Below threshold"
  has_coordinates  false when the pincode is not in the pincode→lat/lon map
                   (always false for now; placeholder for a future geo lookup)

Thresholds (read from organisations/{org_id}, these are the defaults):
  min_reports      = 10
  min_contributors = 2
  min_increase     = 30   (percent, integer)
  min_previous     = 5

"Needs review" iff:
  current_reports >= min_reports
  AND current_contributors >= min_contributors
  AND previous_reports >= min_previous
  AND increase% >= min_increase   (increase% = round((curr-prev)/prev*100))
"Not enough history" iff previous_reports < min_previous (overrides below-threshold).
Otherwise "Below threshold".

Error policy:
  Any Firestore read failure raises HTTP 500 with a message.
  An empty result set returns {"hotspots": [], ...} — not an error.

Scaling note:
  All aggregation is in-process (O(N_docs)). Acceptable at MVP scale.
  At high volume, pre-aggregate into counter shards.
"""

import logging
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from typing import Any

import firebase_admin.firestore
from fastapi import APIRouter, Depends, HTTPException, Query, status
from google.cloud.firestore_v1.base_query import FieldFilter

from app.core.auth import get_org_user

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/hotspots", tags=["hotspots"])

# India Standard Time offset
_IST = timezone(timedelta(hours=5, minutes=30))

VALID_PERIODS    = {"7d": 7, "14d": 14, "30d": 30}
VALID_CATEGORIES = {"all", "respiratory", "cardiovascular", "metabolic", "general"}

# Statuses that count toward report/case totals
COUNTING_STATUSES = {"active", "corrected", "confirmed"}

# Default hotspot thresholds — overridden per org from Firestore
DEFAULT_THRESHOLDS = {
    "min_reports":      10,
    "min_contributors": 2,
    "min_increase":     30,
    "min_previous":     5,
}


# ── Helpers ────────────────────────────────────────────────────────────────────

def _db() -> Any:
    return firebase_admin.firestore.client()


def _today_ist() -> date:
    """Return today's date in India Standard Time."""
    return datetime.now(_IST).date()


def _window_dates(today: date, days: int) -> tuple[str, str, str, str]:
    """
    Return (curr_start, curr_end, prev_start, prev_end) as ISO date strings.

    The current window covers exactly `days` calendar days ending with and
    including today:
      current  window : [today - (days-1), today]  (inclusive both ends)
      previous window : [today - 2*(days-1) - 1, today - days]  (same length)

    Stored as half-open intervals for the Firestore query
    (reported_date >= start  AND  reported_date < end):
      curr_start = today - (days - 1)
      curr_end   = today + 1 day        ← exclusive, so today IS included
      prev_start = today - 2*(days-1) - 1  = curr_start - days
      prev_end   = curr_start              ← exclusive, so curr_start-1 IS included

    Example for days=7, today=2026-12-29:
      current  : 2026-12-23 … 2026-12-29  (7 days, today included)
      previous : 2026-12-16 … 2026-12-22  (7 days, equal length)
      curr_end   = "2026-12-30"  (exclusive upper bound)
      prev_end   = "2026-12-23"  (exclusive upper bound)
    """
    curr_start = today - timedelta(days=days - 1)
    curr_end   = today + timedelta(days=1)         # exclusive: today included
    prev_start = curr_start - timedelta(days=days)
    prev_end   = curr_start                        # exclusive: curr_start - 1 included
    return (
        curr_start.isoformat(),
        curr_end.isoformat(),
        prev_start.isoformat(),
        prev_end.isoformat(),
    )


def _fetch_org_reports(
    db: Any,
    org_id: str,
    date_start: str,
    date_end: str,
    category: str,
) -> list[dict[str, Any]]:
    """
    Fetch health_reports for org_id in [date_start, date_end) by reported_date.
    category "all" skips the category filter.

    Returns raw dicts; raises RuntimeError on Firestore failure.

    Index used (must exist in firestore.indexes.json):
      org_id ASC + reported_date ASC + category ASC   (when category != all)
      org_id ASC + reported_date ASC                  (when category == all)
    """
    coll = db.collection("health_reports")
    q = (
        coll
        .where(filter=FieldFilter("org_id",        "==", org_id))
        .where(filter=FieldFilter("reported_date", ">=", date_start))
        .where(filter=FieldFilter("reported_date", "<",  date_end))
    )
    if category != "all":
        q = q.where(filter=FieldFilter("category", "==", category))

    try:
        docs = q.get()
    except Exception as exc:
        raise RuntimeError(
            f"Firestore query failed (org={org_id} "
            f"reported_date=[{date_start},{date_end}) category={category}): {exc}"
        )

    return [d.to_dict() for d in docs]


def _load_thresholds(db: Any, org_id: str) -> dict[str, int]:
    """
    Load hotspot thresholds from organisations/{org_id}.
    Falls back to DEFAULT_THRESHOLDS for any missing key.
    Does NOT raise on missing document — just uses defaults.
    """
    thresholds = dict(DEFAULT_THRESHOLDS)
    try:
        snap = db.collection("organisations").document(org_id).get()
        if snap.exists:
            data = snap.to_dict() or {}
            for key in DEFAULT_THRESHOLDS:
                if key in data and isinstance(data[key], (int, float)):
                    thresholds[key] = int(data[key])
    except Exception as exc:
        logger.warning(
            "Could not load thresholds for org %s — using defaults: %s", org_id, exc
        )
    return thresholds


def _aggregate(docs: list[dict[str, Any]]) -> dict[str, dict]:
    """
    Group documents by pincode and aggregate:
      - report_count  (len of COUNTING_STATUSES docs)
      - case_count    (sum of case_count for COUNTING_STATUSES docs)
      - contributors  (set of distinct uploader_uid for COUNTING_STATUSES docs)
      - flagged_count (len of flagged docs)
      - urgent_yes / urgent_no / urgent_not_assessed  (COUNTING_STATUSES only)

    Returns dict keyed by pincode.
    """
    result: dict[str, dict[str, Any]] = {}

    for doc in docs:
        pin    = doc.get("pincode", "")
        if not pin:
            continue

        s      = doc.get("status", "active")
        count  = int(doc.get("case_count") or 0)
        uid    = doc.get("uploader_uid", "")
        ref    = doc.get("urgent_referral", "not_assessed")

        if pin not in result:
            result[pin] = {
                "report_count":  0,
                "case_count":    0,
                "contributors":  set(),
                "flagged_count": 0,
                "urgent_yes":          0,
                "urgent_no":           0,
                "urgent_not_assessed": 0,
            }

        if s == "flagged":
            result[pin]["flagged_count"] += 1
        elif s in COUNTING_STATUSES:
            result[pin]["report_count"] += 1
            result[pin]["case_count"]   += count
            if uid:
                result[pin]["contributors"].add(uid)
            if ref == "yes":
                result[pin]["urgent_yes"] += 1
            elif ref == "no":
                result[pin]["urgent_no"] += 1
            else:
                result[pin]["urgent_not_assessed"] += 1

    return result


def _hotspot_status(
    curr_reports: int,
    prev_reports: int,
    contributors: int,
    thresholds: dict[str, int],
) -> str:
    """
    Return "Needs review", "Not enough history", or "Below threshold".

    "Not enough history" takes priority over all other checks when
    prev_reports < min_previous.
    """
    if prev_reports < thresholds["min_previous"]:
        return "Not enough history"

    increase_pct = round((curr_reports - prev_reports) / prev_reports * 100)

    if (
        curr_reports  >= thresholds["min_reports"]
        and contributors >= thresholds["min_contributors"]
        and increase_pct >= thresholds["min_increase"]
    ):
        return "Needs review"

    return "Below threshold"


# ── GET /api/hotspots ──────────────────────────────────────────────────────────

@router.get("")
async def get_hotspots(
    period:   str = Query(default="7d",  description="7d | 14d | 30d"),
    category: str = Query(default="all", description="all | respiratory | cardiovascular | metabolic | general"),
    current_user: dict = Depends(get_org_user("hospital_admin")),
) -> dict[str, Any]:
    """
    Returns aggregated hotspot data for the hospital admin dashboard.

    Counts are based on reported_date (not created_at) in India Standard Time.
    ESI level is not used; urgent_referral replaces it.

    Response:
    {
      "hotspots": [
        {
          "pincode":               "600001",
          "status":                "Needs review",
          "has_coordinates":       false,
          "current_reports":       12,
          "current_cases":         48,
          "current_contributors":  3,
          "previous_reports":      7,
          "previous_cases":        21,
          "flagged_count":         1,
          "urgent_referral_yes":          2,
          "urgent_referral_no":           8,
          "urgent_referral_not_assessed": 2
        }
      ],
      "meta": {
        "org_id":        "...",
        "period":        "7d",
        "category":      "all",
        "current_start": "2026-12-23",
        "current_end":   "2026-12-30",
        "previous_start":"2026-12-16",
        "previous_end":  "2026-12-23",
        "generated_at":  "...",
        "thresholds": {
          "min_reports": 10, "min_contributors": 2,
          "min_increase": 30, "min_previous": 5
        }
      }
    }
    """
    # ── Validate params ───────────────────────────────────────────────────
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

    # ── Load thresholds ───────────────────────────────────────────────────
    thresholds = _load_thresholds(db, org_id)

    # ── Fetch both windows ────────────────────────────────────────────────
    try:
        curr_docs = _fetch_org_reports(db, org_id, curr_start, curr_end, category)
    except RuntimeError as exc:
        logger.error("hotspots current-window query failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to load current-period reports.",
        )

    try:
        prev_docs = _fetch_org_reports(db, org_id, prev_start, prev_end, category)
    except RuntimeError as exc:
        logger.error("hotspots previous-window query failed: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Failed to load previous-period reports.",
        )

    # ── Aggregate ─────────────────────────────────────────────────────────
    curr_agg = _aggregate(curr_docs)
    prev_agg = _aggregate(prev_docs)

    # ── Build hotspot rows ────────────────────────────────────────────────
    # Include every pincode that appears in the current window
    # (even if zero counting docs — flagged-only pincodes still appear).
    # Also include pincodes that only appear in the previous window
    # so the admin can see declining areas.
    all_pincodes = set(curr_agg) | set(prev_agg)

    hotspots = []
    for pin in sorted(all_pincodes):
        curr = curr_agg.get(pin, {})
        prev = prev_agg.get(pin, {})

        curr_reports  = curr.get("report_count",  0)
        curr_cases    = curr.get("case_count",    0)
        curr_contribs = len(curr.get("contributors", set()))
        prev_reports  = prev.get("report_count",  0)
        prev_cases    = prev.get("case_count",    0)
        flagged       = curr.get("flagged_count", 0)

        hs = _hotspot_status(curr_reports, prev_reports, curr_contribs, thresholds)

        hotspots.append({
            "pincode":               pin,
            "status":                hs,
            "has_coordinates":       False,  # geo lookup not implemented yet
            "current_reports":       curr_reports,
            "current_cases":         curr_cases,
            "current_contributors":  curr_contribs,
            "previous_reports":      prev_reports,
            "previous_cases":        prev_cases,
            "flagged_count":         flagged,
            "urgent_referral_yes":          curr.get("urgent_yes",          0),
            "urgent_referral_no":           curr.get("urgent_no",           0),
            "urgent_referral_not_assessed": curr.get("urgent_not_assessed", 0),
        })

    # Sort: Needs review first, then Not enough history, then Below threshold;
    # within each group sort by current_reports descending.
    _STATUS_ORDER = {"Needs review": 0, "Not enough history": 1, "Below threshold": 2}
    hotspots.sort(key=lambda h: (_STATUS_ORDER.get(h["status"], 3), -h["current_reports"]))

    return {
        "hotspots": hotspots,
        "meta": {
            "org_id":         org_id,
            "period":         period,
            "category":       category,
            "current_start":  curr_start,
            "current_end":    curr_end,
            "previous_start": prev_start,
            "previous_end":   prev_end,
            "generated_at":   datetime.now(timezone.utc).isoformat(),
            "thresholds":     thresholds,
        },
    }
