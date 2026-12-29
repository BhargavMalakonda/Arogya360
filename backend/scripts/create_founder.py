"""
create_founder.py
-----------------
Bootstrap the platform_admin (founder) account.

Environment variables required (set in backend/.env or the shell):
  FOUNDER_EMAIL     — email for the platform admin account
  FOUNDER_PASSWORD  — password for the platform admin account
  FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
                    — Firebase Admin SDK service-account credentials
                      (same keys used by the backend)

Run once:
  cd backend
  python scripts/create_founder.py

Re-running is safe: if the account already exists its custom claims and
Firestore profile are updated to match.  The password is only set on the
initial creation; re-runs never change it (use the Firebase Console or
the Firebase Auth password-reset flow instead).

What this script does:
  1. Creates (or reuses) a Firebase Auth account with the supplied credentials.
  2. Sets custom claims: {"role": "platform_admin"}  (no org_id).
  3. Writes / updates a users/{uid} Firestore document.

Nothing is logged or printed that could reveal the password.
"""

import os
import sys
import logging

logging.basicConfig(level=logging.INFO, format="%(levelname)s  %(message)s")
logger = logging.getLogger(__name__)


def main() -> None:
    # ── Load .env before importing firebase_admin ──────────────────────────
    from dotenv import load_dotenv
    load_dotenv()

    email    = os.environ.get("FOUNDER_EMAIL", "").strip()
    password = os.environ.get("FOUNDER_PASSWORD", "").strip()

    if not email or not password:
        logger.error(
            "FOUNDER_EMAIL and FOUNDER_PASSWORD must be set in the environment "
            "or in backend/.env"
        )
        sys.exit(1)

    # ── Initialise Firebase Admin SDK ──────────────────────────────────────
    import firebase_admin
    from firebase_admin import credentials, firestore as fs

    if not firebase_admin._apps:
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

    import firebase_admin.auth as auth

    # ── Create or reuse the Firebase Auth account ──────────────────────────
    is_new = False
    try:
        user = auth.create_user(
            email=email,
            password=password,
            display_name="Platform Admin",
        )
        is_new = True
        logger.info("Created new Firebase Auth account  uid=%s", user.uid)
    except auth.EmailAlreadyExistsError:
        user = auth.get_user_by_email(email)
        logger.info("Reusing existing Firebase Auth account  uid=%s", user.uid)

    uid = user.uid

    # ── Set custom claims ──────────────────────────────────────────────────
    # platform_admin has no org_id.
    auth.set_custom_user_claims(uid, {"role": "platform_admin"})
    logger.info("Custom claims set  role=platform_admin  uid=%s", uid)

    # ── Write Firestore users/{uid} ────────────────────────────────────────
    from datetime import datetime, timezone

    db  = fs.client()
    ref = db.collection("users").document(uid)
    now = datetime.now(timezone.utc)

    existing = ref.get()
    if existing.exists:
        ref.update({
            "role":       "platform_admin",
            "disabled":   False,
            "updated_at": now,
        })
        logger.info("Updated Firestore users/%s", uid)
    else:
        ref.set({
            "uid":        uid,
            "email":      email,
            "name":       "Platform Admin",
            "role":       "platform_admin",
            "disabled":   False,
            "created_at": now,
            "updated_at": now,
        })
        logger.info("Created Firestore users/%s", uid)

    logger.info("Done.")
    if is_new:
        logger.info(
            "\nNext steps:\n"
            "  1. The account is active immediately — log in with the\n"
            "     email/password you supplied.\n"
            "  2. Force-refresh the token in the browser (or call\n"
            "     auth.currentUser.getIdToken(true)) to pick up the\n"
            "     platform_admin claim.\n"
            "  3. Verify in the Firebase Console → Authentication →\n"
            "     Users → Custom claims column.\n"
        )
    else:
        logger.info(
            "\nAccount already existed — claims and Firestore profile updated.\n"
            "Password was NOT changed. Use Firebase Console or password-reset\n"
            "if you need to change it.\n"
        )


if __name__ == "__main__":
    main()
