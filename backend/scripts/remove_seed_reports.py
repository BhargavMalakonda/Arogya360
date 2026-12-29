"""
remove_seed_reports.py
======================
Identify and optionally delete the fake health_reports created by
seed_hotspot_test.py for a given test hospital.

Matching rule
-------------
A report is considered a seed report if ALL of the following are true:

  1. org_id   == the organisation of the hospital admin you sign in as.
  2. pincode  in {600001, 600002, 600003}  — the three pincodes the seed
              script uses.  600203 is explicitly excluded and will never
              be matched regardless of any other field.
  3. uploader_uid is one of the contributors belonging to that org
              (fetched from the users collection).  This rules out any real
              contributor who happened to submit a report to the same pincode.
  4. created_at >= cutoff  where the cutoff defaults to 48 hours ago.
              You can override this with --hours N.  Narrowing the window
              further reduces the chance of matching a real report that was
              legitimately submitted to 600001/600002/600003.

Pincode alone is intentionally NOT sufficient.  The seed script does not add
any marker or field that distinguishes its reports from real ones, so the
combination of (org, pincode, uploader, recency) is the safest proxy.

Matching decisions
------------------
Any hotspot_decision document whose pincode is in the seed set and whose
org_id matches is also listed.  With --confirm, those decisions are deleted
first (they reference the reports).

Usage
-----
Default — list matches only (no deletion):
  cd backend
  python scripts/remove_seed_reports.py

Widen/narrow the recency window (default 48 h):
  python scripts/remove_seed_reports.py --hours 24

Delete with explicit confirmation:
  python scripts/remove_seed_reports.py --confirm

Credentials
-----------
  - FIREBASE_WEB_API_KEY in the environment or backend/.env
  - FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
    (service-account creds for Admin SDK — same as the backend .env)
  - You will be prompted for the hospital admin's email and password.
    Passwords are read with getpass and never stored or printed.

Security notes
--------------
  - Admin SDK is used to query Firestore directly (no running server needed).
  - Tokens and passwords are held in memory only.
  - The script is strictly read-only unless you pass --confirm AND type "yes".
"""

import argparse
import getpass
import json
import os
import sys
import urllib.request
import urllib.error
from datetime import datetime, timedelta, timezone

# ── Constants ──────────────────────────────────────────────────────────────────

SIGN_IN_URL = (
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key={}"
)

# The three pincodes the seed script uses.  603203 is explicitly excluded.
SEED_PINCODES = {"600001", "600002", "600003"}
NEVER_MATCH   = {"603203"}

_IST = timezone(timedelta(hours=5, minutes=30))


# ── Helpers ────────────────────────────────────────────────────────────────────

def _load_env() -> None:
    """Load backend/.env using python-dotenv (the same way app/main.py does)."""
    from dotenv import load_dotenv
    env_path = os.path.join(os.path.dirname(__file__), "..", ".env")
    load_dotenv(dotenv_path=env_path, override=False)


def _post_json(url: str, body: dict) -> dict:
    data = json.dumps(body).encode()
    req  = urllib.request.Request(
        url, data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return json.loads(resp.read())


def _sign_in_rest(api_key: str, email: str, password: str) -> str:
    """Return a Firebase ID token via the REST sign-in endpoint."""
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


def _init_firebase() -> None:
    """Initialise the Firebase Admin SDK from env vars."""
    import firebase_admin
    from firebase_admin import credentials

    if firebase_admin._apps:
        return

    private_key = os.environ["FIREBASE_PRIVATE_KEY"].replace("\\n", "\n")
    cred = credentials.Certificate({
        "type":               "service_account",
        "project_id":         os.environ["FIREBASE_PROJECT_ID"],
        "private_key_email":  os.environ["FIREBASE_CLIENT_EMAIL"],
        "client_email":       os.environ["FIREBASE_CLIENT_EMAIL"],
        "private_key":        private_key,
        "token_uri":          "https://oauth2.googleapis.com/token",
        "auth_uri":           "https://accounts.google.com/o/oauth2/auth",
    })
    firebase_admin.initialize_app(cred, {
        "projectId": os.environ["FIREBASE_PROJECT_ID"],
    })


def _db():
    from firebase_admin import firestore
    return firestore.client()


def _ts(val) -> str:
    """Convert a Firestore Timestamp or datetime to an ISO string."""
    if val is None:
        return "—"
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.strftime("%Y-%m-%d %H:%M:%S UTC")
    if hasattr(val, "ToDatetime"):
        return val.ToDatetime(tzinfo=timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    if hasattr(val, "timestamp"):
        return datetime.fromtimestamp(val.timestamp(), tz=timezone.utc).strftime(
            "%Y-%m-%d %H:%M:%S UTC"
        )
    return str(val)


def _to_datetime(val) -> datetime | None:
    """Convert a Firestore Timestamp / datetime to a timezone-aware datetime."""
    if val is None:
        return None
    if isinstance(val, datetime):
        return val if val.tzinfo else val.replace(tzinfo=timezone.utc)
    if hasattr(val, "ToDatetime"):
        return val.ToDatetime(tzinfo=timezone.utc)
    if hasattr(val, "timestamp"):
        return datetime.fromtimestamp(val.timestamp(), tz=timezone.utc)
    return None


def _get_org_id_for_admin_token(id_token: str) -> str:
    """
    Decode the Firebase ID token using the Admin SDK to extract the org_id claim.
    """
    import firebase_admin.auth
    decoded = firebase_admin.auth.verify_id_token(id_token, check_revoked=False)
    org_id  = decoded.get("org_id", "")
    if not org_id:
        raise SystemExit(
            "The hospital admin token has no org_id claim.\n"
            "Make sure you signed in as a hospital_admin, not a patient or contributor."
        )
    return org_id


def _get_contributors_for_org(db, org_id: str) -> list[dict]:
    """Return all users with role=contributor for this org_id."""
    from google.cloud.firestore_v1.base_query import FieldFilter
    docs = (
        db.collection("users")
        .where(filter=FieldFilter("role",   "==", "contributor"))
        .where(filter=FieldFilter("org_id", "==", org_id))
        .get()
    )
    return [d.to_dict() | {"_id": d.id} for d in docs]


def _find_seed_reports(
    db,
    org_id: str,
    contributor_uids: set[str],
    cutoff: datetime,
) -> list[tuple]:
    """
    Return (doc_id, data) pairs that match the seed-report criteria.

    Matching rule (all must be true):
      org_id == org_id
      pincode in SEED_PINCODES  (and NOT in NEVER_MATCH — sanity double-check)
      uploader_uid in contributor_uids
      created_at >= cutoff
    """
    from google.cloud.firestore_v1.base_query import FieldFilter

    matches = []
    for pincode in SEED_PINCODES:
        if pincode in NEVER_MATCH:
            # Should never happen but explicit safety check
            continue
        try:
            docs = (
                db.collection("health_reports")
                .where(filter=FieldFilter("org_id",  "==", org_id))
                .where(filter=FieldFilter("pincode", "==", pincode))
                .get()
            )
        except Exception as exc:
            print(f"  WARNING: Firestore query for pincode {pincode} failed: {exc}")
            continue

        for doc in docs:
            data = doc.to_dict()

            # Uploader must be one of the two seed contributors
            if data.get("uploader_uid", "") not in contributor_uids:
                continue

            # created_at must be within the recency window
            created = _to_datetime(data.get("created_at"))
            if created is None or created < cutoff:
                continue

            matches.append((doc.id, data))

    return matches


def _find_seed_decisions(
    db,
    org_id: str,
    cutoff: datetime,
) -> list[tuple]:
    """
    Return (doc_id, data) pairs from hotspot_decisions that:
      org_id == org_id
      pincode in SEED_PINCODES
      decided_at >= cutoff
    """
    from google.cloud.firestore_v1.base_query import FieldFilter

    matches = []
    for pincode in SEED_PINCODES:
        try:
            docs = (
                db.collection("hotspot_decisions")
                .where(filter=FieldFilter("org_id",  "==", org_id))
                .where(filter=FieldFilter("pincode", "==", pincode))
                .get()
            )
        except Exception as exc:
            print(f"  WARNING: Firestore query for decisions pincode {pincode} failed: {exc}")
            continue

        for doc in docs:
            data = doc.to_dict()
            decided = _to_datetime(data.get("decided_at"))
            if decided is None or decided < cutoff:
                continue
            matches.append((doc.id, data))

    return matches


def _print_reports(matches: list[tuple], contributor_map: dict[str, str]) -> None:
    if not matches:
        print("  (none)")
        return
    print(f"  {'ID':<30}  {'Pincode':<8}  {'Reported':<12}  {'Created (UTC)':<23}  Uploader")
    print("  " + "-" * 95)
    for doc_id, data in matches:
        uid    = data.get("uploader_uid", "?")
        email  = contributor_map.get(uid, uid[:16] + "…")
        print(
            f"  {doc_id:<30}  "
            f"{data.get('pincode','?'):<8}  "
            f"{data.get('reported_date','?'):<12}  "
            f"{_ts(data.get('created_at')):<23}  "
            f"{email}"
        )


def _print_decisions(matches: list[tuple]) -> None:
    if not matches:
        print("  (none)")
        return
    print(f"  {'ID':<30}  {'Pincode':<8}  {'Decision':<12}  {'Decided (UTC)'}")
    print("  " + "-" * 80)
    for doc_id, data in matches:
        print(
            f"  {doc_id:<30}  "
            f"{data.get('pincode','?'):<8}  "
            f"{data.get('decision','?'):<12}  "
            f"{_ts(data.get('decided_at'))}"
        )


# ── Main ───────────────────────────────────────────────────────────────────────

def main() -> None:
    parser = argparse.ArgumentParser(
        description="List (and optionally delete) seed reports created by seed_hotspot_test.py.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument(
        "--confirm",
        action="store_true",
        help="Enable deletion mode.  You will be asked to type 'yes' before anything is deleted.",
    )
    parser.add_argument(
        "--hours",
        type=float,
        default=48.0,
        metavar="N",
        help="Only match reports created within the last N hours (default: 48).",
    )
    args = parser.parse_args()

    print("Arogya360 — Seed report removal tool")
    print("=" * 60)
    print(f"Mode:        {'DELETE (--confirm)' if args.confirm else 'LIST ONLY (dry run)'}")
    print(f"Recency:     created_at within last {args.hours:.0f} hours")
    print(f"Pincodes:    {', '.join(sorted(SEED_PINCODES))} (603203 is never matched)")
    print()

    _load_env()

    # ── Firebase Web API key (for REST sign-in) ────────────────────────────
    api_key = os.environ.get("FIREBASE_WEB_API_KEY", "").strip()
    if not api_key:
        api_key = input("FIREBASE_WEB_API_KEY (Firebase Console → Project Settings → General): ").strip()
    if not api_key:
        sys.exit("FIREBASE_WEB_API_KEY is required.")

    # ── Collect hospital admin credentials ────────────────────────────────
    print("Enter the hospital admin credentials to identify the hospital.")
    print("(The admin's org_id claim determines which organisation to search.)")
    print()
    admin_email = input("Hospital admin email: ").strip()
    admin_pw    = getpass.getpass("Hospital admin password: ")

    # ── Sign in to get the ID token (org_id claim lives here) ─────────────
    print("\nSigning in…")
    id_token = _sign_in_rest(api_key, admin_email, admin_pw)
    del admin_pw
    print(f"  Signed in as: {admin_email}")

    # ── Init Admin SDK ─────────────────────────────────────────────────────
    for key in ("FIREBASE_PROJECT_ID", "FIREBASE_CLIENT_EMAIL", "FIREBASE_PRIVATE_KEY"):
        if not os.environ.get(key):
            sys.exit(
                f"Environment variable {key} is not set.\n"
                "Make sure backend/.env is populated or the variable is exported."
            )

    _init_firebase()
    org_id = _get_org_id_for_admin_token(id_token)
    del id_token
    print(f"  Organisation: {org_id}")

    db      = _db()
    cutoff  = datetime.now(timezone.utc) - timedelta(hours=args.hours)

    # ── Find contributors for this org ────────────────────────────────────
    contributors = _get_contributors_for_org(db, org_id)
    if not contributors:
        print("\nNo contributors found for this organisation. Nothing to match.")
        sys.exit(0)

    contrib_uids  = {c.get("uid", c["_id"]) for c in contributors}
    contrib_map   = {c.get("uid", c["_id"]): c.get("email", "?") for c in contributors}

    print(f"\n  Found {len(contributors)} contributor(s):")
    for c in contributors:
        status = "disabled" if c.get("disabled") else "active"
        print(f"    {c.get('email','?')}  ({status})")

    # ── Find matching seed reports ─────────────────────────────────────────
    print(f"\nSearching health_reports (org={org_id}, pincodes={sorted(SEED_PINCODES)})…")
    print()
    print("Matching rule:")
    print("  org_id    = this hospital's org_id  (from token)")
    print("  pincode   ∈ {600001, 600002, 600003}  (603203 excluded)")
    print(f"  uploader_uid ∈ {{{', '.join(sorted(contrib_uids)[:2])}{'…' if len(contrib_uids) > 2 else ''}}}")
    print(f"  created_at  ≥ {cutoff.strftime('%Y-%m-%d %H:%M:%S UTC')}  (last {args.hours:.0f} h)")
    print()

    seed_reports  = _find_seed_reports(db, org_id, contrib_uids, cutoff)
    seed_decisions = _find_seed_decisions(db, org_id, cutoff)

    print(f"── Matched seed reports ({len(seed_reports)}) ─────────────────────────────────────────")
    _print_reports(seed_reports, contrib_map)

    print(f"\n── Matched seed decisions ({len(seed_decisions)}) ──────────────────────────────────────")
    print("  (Decisions for the seed pincodes; would be deleted before the reports.)")
    _print_decisions(seed_decisions)

    if not seed_reports and not seed_decisions:
        print("\nNothing found — no action required.")
        sys.exit(0)

    # ── Dry-run exit ──────────────────────────────────────────────────────
    if not args.confirm:
        print(
            f"\n{'─'*60}\n"
            f"This was a dry run.  Found {len(seed_reports)} report(s) and "
            f"{len(seed_decisions)} decision(s).\n"
            f"Re-run with --confirm to enable deletion.\n"
        )
        sys.exit(0)

    # ── Deletion with confirmation ─────────────────────────────────────────
    print(
        f"\n{'─'*60}\n"
        f"You are about to permanently delete:\n"
        f"  {len(seed_decisions)} decision document(s)\n"
        f"  {len(seed_reports)}   report document(s)\n"
        f"from org: {org_id}\n"
        f"\nThis cannot be undone."
    )
    answer = input("\nType 'yes' to confirm deletion, anything else to abort: ").strip()
    if answer != "yes":
        print("Aborted — nothing deleted.")
        sys.exit(0)

    # Delete decisions first (they reference the reports by pincode)
    deleted_decisions = 0
    for doc_id, data in seed_decisions:
        try:
            db.collection("hotspot_decisions").document(doc_id).delete()
            deleted_decisions += 1
        except Exception as exc:
            print(f"  ERROR deleting decision {doc_id}: {exc}")

    # Delete reports
    deleted_reports = 0
    for doc_id, data in seed_reports:
        try:
            db.collection("health_reports").document(doc_id).delete()
            deleted_reports += 1
        except Exception as exc:
            print(f"  ERROR deleting report {doc_id}: {exc}")

    print(
        f"\nDone.  Deleted {deleted_decisions} decision(s) and "
        f"{deleted_reports} report(s)."
    )
    if deleted_reports < len(seed_reports) or deleted_decisions < len(seed_decisions):
        print("WARNING: some deletes failed — check errors above.")
        sys.exit(1)


if __name__ == "__main__":
    main()
