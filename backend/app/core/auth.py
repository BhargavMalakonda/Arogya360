"""
auth.py
Firebase ID-token verification and role / org enforcement.

Roles (custom claims on the Firebase Auth token):
  platform_admin  — founder; manages hospitals and their admins
  hospital_admin  — manages own organisation's contributors
  contributor     — submits reports for their organisation

Claims set on the token:
  role    — one of the three above
  org_id  — Firestore organisations/{id} (absent for platform_admin)

Security contract:
  * org_id is ALWAYS taken from the verified token, never from the request.
  * get_org_user() additionally checks:
      - the user document's `disabled` flag (HTTP 403)
      - the organisation's `active` flag   (HTTP 403)
      - check_revoked=True on every verification call
"""

import logging

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import firebase_admin.auth
import firebase_admin.firestore

logger = logging.getLogger(__name__)

_bearer_scheme = HTTPBearer(auto_error=False)

ALLOWED_ROLES = frozenset({"platform_admin", "hospital_admin", "contributor"})


# ── Base token verification ────────────────────────────────────────────────────

async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
) -> dict:
    """
    Verify a Firebase ID token (check_revoked=True).

    Returns the decoded token dict (includes uid, role, org_id claims).
    Raises HTTP 401 on missing / invalid / expired / revoked tokens.
    """
    if credentials is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authorization header missing or malformed.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    token = credentials.credentials
    try:
        decoded: dict = firebase_admin.auth.verify_id_token(
            token, check_revoked=True, clock_skew_seconds=10
        )
    except firebase_admin.auth.RevokedIdTokenError as exc:
        logger.warning("401 RevokedIdTokenError: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has been revoked.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except firebase_admin.auth.ExpiredIdTokenError as exc:
        logger.warning("401 ExpiredIdTokenError: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except firebase_admin.auth.InvalidIdTokenError as exc:
        logger.warning("401 InvalidIdTokenError: %s", exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except Exception as exc:
        logger.warning("401 %s: %s", type(exc).__name__, exc)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Could not validate credentials.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    return decoded


def require_role(*roles: str):
    """
    Dependency factory: verify token and enforce one of the given roles.

    Usage:
        async def handler(user=Depends(require_role("hospital_admin"))):
            ...

    Raises:
        HTTP 401 — token missing / invalid (from get_current_user)
        HTTP 403 — authenticated but role claim not in `roles`
    """
    required = frozenset(roles)

    async def _dependency(
        current_user: dict = Depends(get_current_user),
    ) -> dict:
        user_role: str | None = current_user.get("role")
        if user_role not in required:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Access denied. Required role: "
                    f"{' or '.join(sorted(required))}."
                ),
            )
        return current_user

    return _dependency


def get_org_user(*roles: str):
    """
    Dependency factory: verify token, enforce role, then check that:
      1. The users/{uid} document is not disabled.
      2. The organisations/{org_id} document exists and is active.

    org_id is read exclusively from the verified token claim — never from
    the request body or query parameters.

    Returns the decoded token dict on success.

    Raises:
        HTTP 401 — token problems
        HTTP 403 — wrong role, disabled user, or inactive organisation
        HTTP 500 — Firestore read error
    """
    required = frozenset(roles)

    async def _dependency(
        current_user: dict = Depends(get_current_user),
    ) -> dict:
        user_role: str | None = current_user.get("role")
        if user_role not in required:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    f"Access denied. Required role: "
                    f"{' or '.join(sorted(required))}."
                ),
            )

        uid    = current_user["uid"]
        org_id = current_user.get("org_id")

        if not org_id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Token is missing org_id claim.",
            )

        db = firebase_admin.firestore.client()

        # Check user is not disabled in Firestore
        try:
            user_snap = db.collection("users").document(uid).get()
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to verify user status.",
            )
        if user_snap.exists and user_snap.to_dict().get("disabled", False):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your account has been disabled.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        # Check organisation is active
        try:
            org_snap = db.collection("organisations").document(org_id).get()
        except Exception:
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Failed to verify organisation status.",
            )
        if not org_snap.exists or not org_snap.to_dict().get("active", False):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Your organisation is inactive or does not exist.",
                headers={"WWW-Authenticate": "Bearer"},
            )

        return current_user

    return _dependency
