"""
seed_hotspot_test.py
====================
Submit clearly fake health reports through the live backend API to create
three recognisable hotspot scenarios for a test hospital.

Scenarios created:
  600001  "Needs review"       — 10+ current reports, 2 contributors, ≥30% increase
  600002  "Not enough history" — 10 current reports, previous < 5
  600003  "Below threshold"    — 3 current reports, well below every threshold

Prerequisites
-------------
  - Backend running at http://localhost:8000 (or set API_BASE_URL env).
  - FIREBASE_WEB_API_KEY set (Firebase Console → Project Settings → General).
  - Two contributor accounts already created for the test hospital.

Usage
-----
  cd backend
  FIREBASE_WEB_API_KEY=AIza... python scripts/seed_hotspot_test.py

The script prompts for the email/password of two contributor accounts
using getpass (passwords never echoed or printed).

What it submits (reported_dates are relative to today in IST):
  Scenario 1 — 600001 — "Needs review"
    Current window (days 1–5):  12 reports, 6 from contrib1, 6 from contrib2
    Previous window (days 8–12): 7 reports from contrib1
    Result: curr=12 ≥ 10, contrib=2, prev=7 ≥ 5, increase=71% ≥ 30%

  Scenario 2 — 600002 — "Not enough history"
    Current window (days 1–3):  10 reports from contrib1
    Previous window:             0 reports
    Result: prev=0 < min_previous=5 → "Not enough history"

  Scenario 3 — 600003 — "Below threshold"
    Current window (day 1):  3 reports from contrib1
    Previous window (day 8): 3 reports from contrib1
    Result: curr=3 < min_reports=10 → "Below threshold"

Security
--------
  - Passwords read with getpass — never stored or printed.
  - Tokens held in memory only — never logged.
  - client_report_id is a random UUID per submission (idempotency key).
"""

import getpass
import json
import os
import sys
import uuid
import urllib.request
import urllib.error
from datetime import date, datetime, timedelta, timezone

API_BASE = os.environ.get("API_BASE_URL", "http://localhost:8000").rstrip("/")
SIGN_IN_URL = (
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={}"
)
_IST = timezone(timedelta(hours=5, minutes=30))


def _today_ist() -> date:
    return datetime.now(_IST).date()


def _date(days_ago: int) -> str:
    return (_today_ist() - timedelta(days=days_ago)).isoformat()


def _post_json(url: str, body: dict) -> dict:
    data = json.dumps(body).encode()
    req  = urllib.request.Request(
        url, data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read())


def sign_in(api_key: str, email: str, password: str) -> str:
    try:
        result = _post_json(
            SIGN_IN_URL.format(api_key),
            {"email": email, "password": password, "returnSecureToken": True},
        )
    except urllib.error.HTTPError as exc:
        body = json.loads(exc.read() or b"{}")
        msg  = body.get("error", {}).get("message", str(exc))
        raise SystemExit(f"Sign-in failed for {email}: {msg}")
    return result["idToken"]


def submit_report(token: str, pincode: str, reported_date: str,
                  category: str = "general",
                  urgent_referral: str = "not_assessed",
                  case_count: int = 1) -> dict:
    body = {
        "client_report_id": str(uuid.uuid4()),
        "pincode":          pincode,
        "category":         category,
        "urgent_referral":  urgent_referral,
        "reported_date":    reported_date,
        "mode":             "individual",
        "case_count":       case_count,
    }
    data = json.dumps(body).encode()
    req  = urllib.request.Request(
        f"{API_BASE}/api/reports",
        data=data,
        headers={
            "Content-Type":  "application/json",
            "Authorization": f"Bearer {token}",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        body = json.loads(exc.read() or b"{}")
        raise RuntimeError(
            f"POST /api/reports failed {exc.code}: {body.get('detail', exc)}"
        )


def main():
    print("Arogya360 — Hotspot test-data seeder")
    print("=" * 60)
    print("This script submits fake reports to the running local backend.")
    print("Passwords are never stored or printed.\n")

    # ── Firebase Web API key ───────────────────────────────────────────────
    env_path = os.path.join(os.path.dirname(__file__), "..", ".env")
    if os.path.isfile(env_path):
        with open(env_path, encoding="utf-8") as f:
            for line in f:
                line = line.strip()
                if line and not line.startswith("#") and "=" in line:
                    k, _, v = line.partition("=")
                    os.environ.setdefault(k.strip(), v.strip())

    api_key = os.environ.get("FIREBASE_WEB_API_KEY", "").strip()
    if not api_key:
        api_key = input("FIREBASE_WEB_API_KEY: ").strip()
    if not api_key:
        sys.exit("FIREBASE_WEB_API_KEY is required.")

    # ── Credentials ────────────────────────────────────────────────────────
    print("Enter credentials for TWO contributor accounts in the test hospital.")
    print("\nContributor 1:")
    email1 = input("  Email: ").strip()
    pw1    = getpass.getpass("  Password: ")

    print("\nContributor 2:")
    email2 = input("  Email: ").strip()
    pw2    = getpass.getpass("  Password: ")

    # ── Sign in ────────────────────────────────────────────────────────────
    print("\nSigning in…")
    tok1 = sign_in(api_key, email1, pw1)
    del pw1
    print(f"  Signed in: {email1}")

    tok2 = sign_in(api_key, email2, pw2)
    del pw2
    print(f"  Signed in: {email2}")

    total = 0
    errors = 0

    def submit(tok, pin, days_ago, **kwargs):
        nonlocal total, errors
        try:
            r = submit_report(tok, pin, _date(days_ago), **kwargs)
            total += 1
            status_code = "201"
        except RuntimeError as exc:
            print(f"    ERROR: {exc}")
            errors += 1

    # ── Scenario 1 — 600001 — "Needs review" ──────────────────────────────
    print("\n── Scenario 1: 600001 — Needs review ──────────────────────────")
    print("   12 current reports (6+6), 7 previous reports, 71% increase")
    for d in [1, 1, 2, 2, 3, 4]:
        submit(tok1, "600001", d, urgent_referral="yes")
    for d in [1, 2, 3, 3, 4, 5]:
        submit(tok2, "600001", d, urgent_referral="no")
    for d in [8, 9, 10, 11, 12, 13, 14]:
        submit(tok1, "600001", d, category="respiratory")
    # Remove last — we want exactly 7 previous
    for d in [8, 9, 10, 11, 12, 13]:
        pass  # already submitted above (7 entries: 8..14 inclusive = 7 days)

    # ── Scenario 2 — 600002 — "Not enough history" ────────────────────────
    print("\n── Scenario 2: 600002 — Not enough history ─────────────────────")
    print("   10 current reports, 0 previous → prev < 5")
    for d in [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]:
        submit(tok1, "600002", d, category="metabolic", case_count=2)

    # ── Scenario 3 — 600003 — "Below threshold" ───────────────────────────
    print("\n── Scenario 3: 600003 — Below threshold ─────────────────────────")
    print("   3 current, 3 previous → curr < min_reports=10")
    for d in [1, 2, 3]:
        submit(tok1, "600003", d, category="cardiovascular")
    for d in [8, 9, 10]:
        submit(tok1, "600003", d, category="cardiovascular")

    # ── Summary ────────────────────────────────────────────────────────────
    print(f"\nDone. {total} reports submitted, {errors} errors.")
    if errors:
        print("WARNING: some submissions failed — check the output above.")
        sys.exit(1)

    print("""
Next steps:
  1. Log in as the hospital_admin for this hospital.
  2. Call GET /api/hotspots or open the hospital dashboard.
  3. You should see:
       600001 — Needs review
       600002 — Not enough history
       600003 — Below threshold
""")


if __name__ == "__main__":
    main()
