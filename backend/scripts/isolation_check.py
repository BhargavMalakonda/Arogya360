"""
isolation_check.py
==================
Run org-isolation attacks against a live local backend.

What it does:
  1. Prompts for credentials for two hospital-admin accounts and one
     contributor account per hospital (4 accounts total).
  2. Signs each account in against the Firebase REST Auth endpoint
     (Identity Platform signInWithPassword) to obtain an ID token.
     Tokens are held in memory only and never printed.
  3. First confirms each account can read its own data (sanity check).
  4. Then runs a battery of cross-org attacks and prints PASS/FAIL with
     the HTTP status code for each one.

Prerequisites
-------------
  - Backend running locally at http://localhost:8000 (or set API_BASE_URL env).
  - FIREBASE_WEB_API_KEY set in the environment (or in backend/.env).
    This is the Web API key from Firebase Console → Project Settings → General.
    It is NOT the service-account private key.
  - Four accounts already created via /api/platform/hospitals + password-reset:
      hospital_admin for org A
      contributor for org A
      hospital_admin for org B
      contributor for org B

Usage
-----
  cd backend
  python scripts/isolation_check.py

  Or with environment variables pre-set:
  FIREBASE_WEB_API_KEY=AIza... API_BASE_URL=http://localhost:8000 \\
      python scripts/isolation_check.py

Security notes
--------------
  - Passwords are read with getpass (no echo) and are never stored or printed.
  - ID tokens are held in in-memory variables only.
  - The script exits immediately on any credential prompt error.
"""

import getpass
import json
import os
import sys
import urllib.request
import urllib.error
from dataclasses import dataclass, field
from typing import Any

# ── Config ────────────────────────────────────────────────────────────────────

API_BASE = os.environ.get("API_BASE_URL", "http://localhost:8000").rstrip("/")
SIGN_IN_URL = (
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={}"
)

PASS_STR = "\033[32mPASS\033[0m"
FAIL_STR = "\033[31mFAIL\033[0m"


# ── HTTP helpers (stdlib only) ────────────────────────────────────────────────

def _post_json(url: str, body: dict) -> dict:
    data = json.dumps(body).encode()
    req  = urllib.request.Request(
        url, data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read())


def api(method: str, path: str, token: str,
        body: dict | None = None) -> tuple[int, dict]:
    """Make an authenticated request to the backend. Returns (status, body)."""
    url  = f"{API_BASE}{path}"
    data = json.dumps(body).encode() if body is not None else None
    req  = urllib.request.Request(
        url, data=data,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type":  "application/json",
        },
        method=method,
    )
    try:
        with urllib.request.urlopen(req, timeout=10) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read() or b"{}")


def api_get(path: str, token: str) -> tuple[int, dict]:
    return api("GET", path, token)


def api_post(path: str, token: str, body: dict) -> tuple[int, dict]:
    return api("POST", path, token, body)


def api_patch(path: str, token: str, body: dict) -> tuple[int, dict]:
    return api("PATCH", path, token, body)


# ── Sign-in ────────────────────────────────────────────────────────────────────

def sign_in(api_key: str, email: str, password: str) -> str:
    """Return an ID token. Raises on failure. Never logs the token."""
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


# ── Result tracker ─────────────────────────────────────────────────────────────

@dataclass
class Results:
    rows: list[tuple[str, bool, int, str]] = field(default_factory=list)

    def record(self, name: str, passed: bool, code: int, note: str = ""):
        marker = PASS_STR if passed else FAIL_STR
        print(f"  {marker}  [{code}]  {name}" + (f"  — {note}" if note else ""))
        self.rows.append((name, passed, code, note))

    def summary(self):
        total  = len(self.rows)
        passed = sum(1 for _, ok, _, _ in self.rows if ok)
        print(f"\n{'='*60}")
        print(f"  {passed}/{total} checks passed.")
        if passed < total:
            print("  FAILED checks:")
            for name, ok, code, note in self.rows:
                if not ok:
                    print(f"    [{code}] {name}  {note}")
        print("="*60)
        return passed == total


# ── Individual attack functions ────────────────────────────────────────────────

def check_own_data(label: str, token: str, path: str, results: Results):
    """Confirm an account CAN read its own data."""
    code, body = api_get(path, token)
    results.record(
        f"{label} can read own data ({path})",
        passed=code == 200,
        code=code,
        note="" if code == 200 else str(body.get("detail", "")),
    )


def attack(label: str, method: str, path: str, token: str,
           expected_bad_codes: set[int], results: Results,
           body: dict | None = None):
    """
    Run one attack. The request must NOT return 200/201/204 — any of those
    means the isolation failed.
    """
    if method == "GET":
        code, resp_body = api_get(path, token)
    elif method == "POST":
        code, resp_body = api_post(path, token, body or {})
    else:
        code, resp_body = api_patch(path, token, body or {})

    # For list endpoints, even a 200 that returns empty data is "safe"
    # but we report it separately.
    passed = code in expected_bad_codes
    results.record(label, passed=passed, code=code,
                   note="" if passed else f"unexpected code (want one of {expected_bad_codes})")


# ── Main ───────────────────────────────────────────────────────────────────────

def main():
    print("Arogya360 — Org Isolation Smoke-Test")
    print("=" * 60)
    print("This script sends cross-org attacks to the running backend.")
    print("All tokens and passwords are held in memory only.\n")

    # ── Read Firebase Web API key ──────────────────────────────────────────
    # Load .env if present (simple parser — no extra deps)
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
        api_key = input("FIREBASE_WEB_API_KEY (from Firebase Console → Project Settings): ").strip()
    if not api_key:
        sys.exit("FIREBASE_WEB_API_KEY is required.")

    # ── Collect credentials ────────────────────────────────────────────────
    print("\nEnter credentials for FOUR accounts.")
    print("Hospital A — hospital_admin")
    email_ha  = input("  Email: ").strip()
    pw_ha     = getpass.getpass("  Password: ")

    print("Hospital A — contributor")
    email_ca  = input("  Email: ").strip()
    pw_ca     = getpass.getpass("  Password: ")

    print("Hospital B — hospital_admin")
    email_hb  = input("  Email: ").strip()
    pw_hb     = getpass.getpass("  Password: ")

    print("Hospital B — contributor")
    email_cb  = input("  Email: ").strip()
    pw_cb     = getpass.getpass("  Password: ")

    # ── Sign in (tokens never printed) ────────────────────────────────────
    print("\nSigning in…")
    tok_ha = sign_in(api_key, email_ha, pw_ha)
    print(f"  Signed in: {email_ha}")
    tok_ca = sign_in(api_key, email_ca, pw_ca)
    print(f"  Signed in: {email_ca}")
    tok_hb = sign_in(api_key, email_hb, pw_hb)
    print(f"  Signed in: {email_hb}")
    tok_cb = sign_in(api_key, email_cb, pw_cb)
    print(f"  Signed in: {email_cb}")

    # Tokens are now in tok_ha / tok_ca / tok_hb / tok_cb
    # Passwords are no longer referenced — they go out of scope here.
    del pw_ha, pw_ca, pw_hb, pw_cb

    results = Results()

    # ── 1. Sanity: each account reads its own data ─────────────────────────
    print("\n── Sanity checks (own-data reads) ──────────────────────────────")
    check_own_data("Hospital A admin", tok_ha, "/api/org/contributors",   results)
    check_own_data("Hospital A admin", tok_ha, "/api/reports/org",        results)
    check_own_data("Hospital B admin", tok_hb, "/api/org/contributors",   results)
    check_own_data("Hospital B admin", tok_hb, "/api/reports/org",        results)
    check_own_data("Contributor A",    tok_ca, "/api/reports",            results)
    check_own_data("Contributor B",    tok_cb, "/api/reports",            results)

    # Discover real IDs from B's data so we can try them from A's token.
    code, org_b_reports = api_get("/api/reports/org", tok_hb)
    code, org_b_contribs = api_get("/api/org/contributors", tok_hb)

    b_report_id    = None
    b_contributor_id = None

    if org_b_reports.get("count", 0) > 0:
        b_report_id = org_b_reports["reports"][0]["id"]
        print(f"\n  Using org B report ID for attacks: {b_report_id}")
    else:
        print("\n  NOTE: Org B has no reports — submit at least one before running "
              "flag/respond attacks. Skipping those checks.")

    if org_b_contribs.get("count", 0) > 0:
        b_contributor_id = org_b_contribs["contributors"][0]["uid"]
        print(f"  Using org B contributor UID for attacks: {b_contributor_id}")
    else:
        print("  NOTE: Org B has no contributors — disable-contributor attacks skipped.")

    # ── 2. Cross-org attacks: Hospital A admin vs Hospital B ───────────────
    print("\n── Hospital A admin → Hospital B data ──────────────────────────")

    attack("Admin A list org B reports (GET /api/reports/org returns empty)",
           "GET", "/api/reports/org", tok_ha,
           # 200 with count=0 is the expected safe response — we detect leakage below
           expected_bad_codes={200}, results=results)
    # Verify the 200 returned zero org B reports
    _code, body = api_get("/api/reports/org", tok_ha)
    org_b_ids_in_a_response = {
        r["id"] for r in body.get("reports", [])
        if r.get("org_id") != body.get("org_id")
    }
    results.record(
        "Admin A list returns no org B report IDs",
        passed=len(org_b_ids_in_a_response) == 0,
        code=_code,
        note=f"leaked IDs: {org_b_ids_in_a_response}" if org_b_ids_in_a_response else "",
    )

    if b_report_id:
        attack("Admin A flag org B report → 404",
               "POST", "/api/corrections/flag", tok_ha,
               expected_bad_codes={404},
               results=results,
               body={"report_id": b_report_id, "reason": "attack", "message": "iso_check"})

    if b_contributor_id:
        attack("Admin A disable org B contributor → 404",
               "PATCH", f"/api/org/contributors/{b_contributor_id}/status",
               tok_ha, expected_bad_codes={404},
               results=results, body={"disabled": True})

        attack("Admin A list org B contributors → empty",
               "GET", "/api/org/contributors", tok_ha,
               expected_bad_codes={200}, results=results)
        _code, body = api_get("/api/org/contributors", tok_ha)
        b_uid_leaked = any(
            c["uid"] == b_contributor_id for c in body.get("contributors", [])
        )
        results.record(
            "Admin A contributor list does not contain org B contributor",
            passed=not b_uid_leaked, code=_code,
            note="uid leaked!" if b_uid_leaked else "",
        )

    # ── 3. Contributor A vs Contributor B ─────────────────────────────────
    print("\n── Contributor A → Contributor B data ──────────────────────────")

    attack("Contributor A cannot call /api/reports/org → 403",
           "GET", "/api/reports/org", tok_ca,
           expected_bad_codes={403}, results=results)

    _code, ca_reports = api_get("/api/reports", tok_ca)
    _code2, cb_reports = api_get("/api/reports", tok_cb)

    ca_ids = {r["id"] for r in ca_reports.get("reports", [])}
    cb_ids = {r["id"] for r in cb_reports.get("reports", [])}
    shared = ca_ids & cb_ids
    results.record(
        "Contributor A and B report lists are disjoint",
        passed=len(shared) == 0,
        code=200,
        note=f"shared IDs: {shared}" if shared else "",
    )

    if cb_ids:
        cb_first = next(iter(cb_ids))
        attack("Contributor A respond to contributor B flag → 403",
               "POST", "/api/corrections/respond", tok_ca,
               expected_bad_codes={403, 404},
               results=results,
               body={"report_id": cb_first, "response": "confirmed"})

    # ── 4. Platform admin cannot read reports ─────────────────────────────
    # (Only if a platform_admin email/password is provided via env — optional.)
    pa_email = os.environ.get("FOUNDER_EMAIL", "").strip()
    pa_pw    = os.environ.get("FOUNDER_PASSWORD", "")
    if pa_email and pa_pw:
        print("\n── platform_admin cannot read reports ──────────────────────────")
        try:
            tok_pa = sign_in(api_key, pa_email, pa_pw)
            del pa_pw
            attack("Platform admin GET /api/reports → 403",
                   "GET", "/api/reports", tok_pa,
                   expected_bad_codes={403}, results=results)
            attack("Platform admin GET /api/reports/org → 403",
                   "GET", "/api/reports/org", tok_pa,
                   expected_bad_codes={403}, results=results)
        except SystemExit as exc:
            print(f"  Skipping platform_admin checks: {exc}")
        finally:
            pa_pw = None
    else:
        print("\n  Skipping platform_admin checks — set FOUNDER_EMAIL and "
              "FOUNDER_PASSWORD in env to include them.")

    # ── Summary ────────────────────────────────────────────────────────────
    all_ok = results.summary()
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
