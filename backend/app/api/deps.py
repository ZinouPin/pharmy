import uuid
from datetime import datetime
from typing import Iterable

from fastapi import Depends, HTTPException, status
from fastapi.security import OAuth2PasswordBearer
from jwt import PyJWTError as JWTError
from sqlalchemy.orm import Session

from app.core.security import decode_access_token
from app.database.session import get_db
from app.models.user import User
from app.repositories.user_repository import UserRepository
from app.services.cache_service import cache

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/auth/login")

MAINTENANCE_WRITE_OPERATIONS = {"patient", "pharmacist"}


def _build_cached_user(user_id: str, cached: dict) -> User:
    """Build a lightweight User object from cached auth info.

    ``password_hash`` is set to an empty string — this object is only used for
    auth checks (role, status, token_version) and never for password
    verification.
    """
    created_at_str = cached.get("created_at")
    created_at = datetime.fromisoformat(created_at_str) if created_at_str else None
    return User(
        id=uuid.UUID(user_id) if user_id else uuid.uuid4(),
        token_version=cached.get("token_version", 0),
        status=cached.get("status", ""),
        role=cached.get("role", ""),
        phone=cached.get("phone", ""),
        name=cached.get("name", ""),
        password_hash="",
        created_at=created_at,
    )


def _check_auth_state(token_ver: int, info: dict) -> str | None:
    """Validate a token version + auth-info dict against the live state.

    Returns ``None`` when the state is valid, or a short reason string
    (``"token_version"``, ``"suspended"``, ``"inactive"``) describing why it
    failed. Centralises the rules used by both the per-request auth check and
    the SSE stream revalidation so they can never diverge.
    """
    if int(token_ver) != int(info.get("token_version", -1)):
        return "token_version"
    if info.get("status") == "suspended":
        return "suspended"
    if info.get("role") == "patient" and info.get("status") != "active":
        return "inactive"
    return None


def revalidate_user_auth(user_id: str, token_ver: int, db: Session) -> tuple[bool, str]:
    """Re-check a user's auth state for an already-open connection.

    Used by the SSE stream to periodically verify that a user who was valid at
    connect time is STILL valid (token_version unchanged, not suspended, active
    patient). Cache-then-DB, mirroring ``get_current_user``. Raises nothing —
    the caller decides what to do with the (ok, reason) result. DB / cache
    errors are treated as "still valid" (fail-open) so a transient Redis blip
    doesn't disconnect every open stream.

    Returns ``(True, "")`` when the state is valid, ``(False, reason)`` when
    the user should be disconnected.
    """
    cached = cache.get_user_auth(user_id)
    if cached is not None:
        reason = _check_auth_state(token_ver, cached)
        return (reason is None, reason or "")
    user = UserRepository(db).get_by_id(user_id)
    if user is None:
        return False, "deleted"
    info = {
        "token_version": user.token_version or 0,
        "status": user.status,
        "role": user.role,
    }
    reason = _check_auth_state(token_ver, info)
    # Repopulate the cache (a miss likely means it was invalidated by the very
    # suspend / logout-all we're now detecting, so this is best-effort).
    cache.set_user_auth(
        user_id,
        {
            **info,
            "phone": user.phone,
            "name": user.name,
            "created_at": user.created_at.isoformat() if user.created_at else None,
        },
    )
    return (reason is None, reason or "")


def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: Session = Depends(get_db),
) -> User:
    credentials_exc = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
        headers={"WWW-Authenticate": "Bearer"},
    )
    try:
        payload = decode_access_token(token)
        user_id: str | None = payload.get("sub")
        if user_id is None:
            raise credentials_exc
    except JWTError:
        raise credentials_exc

    token_ver = payload.get("ver")
    if token_ver is None:
        raise credentials_exc

    # ENG-013: read-through auth-info cache.
    cached = cache.get_user_auth(user_id)
    if cached is not None:
        reason = _check_auth_state(int(token_ver), cached)
        if reason == "token_version":
            raise credentials_exc
        if reason == "suspended":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account suspended",
            )
        if reason == "inactive":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Inactive user",
            )
        cached_user = _build_cached_user(user_id, cached)
        # Phase F9 Part 2: bind the authenticated user_id to the per-request
        # ContextVar so subsequent log lines (the access log, any
        # domain-level log, SSE events) carry the user_id automatically.
        from app.middleware.request_logging import bind_user_id

        bind_user_id(cached_user.id)
        return cached_user

    # Cache miss — fall through to database.
    user = UserRepository(db).get_by_id(user_id)
    if user is None:
        raise credentials_exc
    info = {
        "token_version": user.token_version or 0,
        "status": user.status,
        "role": user.role,
    }
    reason = _check_auth_state(int(token_ver), info)
    if reason == "token_version":
        raise credentials_exc
    if reason == "suspended":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Account suspended",
        )
    if reason == "inactive":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user",
        )
    # Populate cache for subsequent requests.
    cache.set_user_auth(
        user_id,
        {
            **info,
            "phone": user.phone,
            "name": user.name,
            "created_at": user.created_at.isoformat() if user.created_at else None,
        },
    )
    # Phase F9 Part 2: bind the authenticated user_id to the per-request
    # ContextVar. See the cache-hit branch above for the rationale.
    from app.middleware.request_logging import bind_user_id

    bind_user_id(user.id)
    return user


def require_not_under_maintenance(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """Block write operations from non-admin roles when maintenance mode is active."""
    if user.role in MAINTENANCE_WRITE_OPERATIONS:
        from app.services.maintenance_service import MaintenanceService

        if MaintenanceService(db).is_enabled():
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Platform is in maintenance mode",
            )
    return user


def require_not_under_maintenance_for_auth(
    db: Session = Depends(get_db),
) -> None:
    """Block the public auth flow (register / login / refresh) when
    maintenance mode is on, without requiring an authenticated user.

    The write paths (medication_requests, pharmacy_responses, profile,
    confirm/undo fulfilment) use :func:`require_not_under_maintenance`
    which depends on :func:`get_current_user` first; the auth endpoints
    can't depend on a user because the user is being created, logging
    in, or refreshing. This helper closes that gap so an admin can lock
    the platform down by simply flipping the flag — no caller is
    sneaking past via a fresh sign-up or a silent refresh.

    The check is a single indexed SELECT on the ``system_settings``
    single-row table; cheap enough to call on every login/refresh.

    Does NOT block :func:`get_current_user` (``/auth/me``) — the SPA
    needs to know an already-logged-in user is still authenticated so
    it can route them to the ``/maintenance`` page instead of
    ``/login``. Does NOT block :func:`logout` / :func:`logout-all` —
    a user can always cleanly sign out, and a revoking admin can
    always tear down their own session.
    """
    from app.services.maintenance_service import MaintenanceService

    if MaintenanceService(db).is_enabled():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Platform is in maintenance mode",
        )


def require_role(*roles: str):
    """Dependency factory: allow only users whose role is in `roles`."""

    def checker(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role not in roles:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not enough permissions",
            )
        return current_user

    return checker


get_current_patient = require_role("patient")
get_current_pharmacist = require_role("pharmacist")
get_current_admin = require_role("admin")


def get_current_approved_pharmacist(
    current_user: User = Depends(get_current_pharmacist),
) -> User:
    """Only pharmacists whose status is 'approved' may pass."""
    if current_user.status != "approved":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Pharmacist account not approved.",
        )
    return current_user


def _roles(roles: Iterable[str]) -> tuple[str, ...]:
    return tuple(roles)


def require_patient_write(
    current_user: User = Depends(require_not_under_maintenance),
) -> User:
    """Patient performing a write operation; also checks maintenance mode."""
    if current_user.role != "patient":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not enough permissions",
        )
    return current_user


def require_pharmacist_write(
    current_user: User = Depends(require_not_under_maintenance),
) -> User:
    """Approved pharmacist performing a write operation; also checks maintenance mode."""
    if current_user.role != "pharmacist":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not enough permissions",
        )
    if current_user.status != "approved":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Pharmacist account not approved.",
        )
    return current_user
