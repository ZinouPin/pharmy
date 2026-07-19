import logging
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_refresh_token,
)
from app.models.refresh_session import RefreshSession
from app.models.user import User
from app.repositories.refresh_session_repository import RefreshSessionRepository
from app.repositories.user_repository import UserRepository

logger = logging.getLogger(__name__)


def _audit_log(
    db: Session,
    *,
    action: str,
    actor_user_id=None,
    entity_id=None,
    details: str | None = None,
) -> None:
    """Best-effort audit row, savepoint-protected."""
    from app.services.audit_log_service import AuditLogService

    AuditLogService(db).log_action(
        action=action,
        entity_type="refresh_session",
        actor_user_id=actor_user_id,
        entity_id=entity_id,
        details=details,
    )


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _to_aware_utc(dt: datetime) -> datetime:
    """Normalize a datetime to timezone-aware UTC.
    
    SQLite strips tzinfo on round-trip through DateTime(timezone=True) columns.
    This helper makes comparisons safe regardless of storage backend.
    """
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class RefreshTokenService:
    """Refresh token lifecycle: issue, rotate, revoke, reuse detection.
    
    Transaction-neutral: write methods only flush(). The caller owns the commit
    so multiple service calls can share one transaction.
    
    Error paths (reuse detection, expiry, suspended) that must persist a
    revocation BEFORE raising an exception commit() first so the revocation is
    durable even though the caller will abort its transaction.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = RefreshSessionRepository(db)
        self.user_repo = UserRepository(db)

    # ------------------------------------------------------------------
    # Issue
    # ------------------------------------------------------------------

    def issue_session(
        self, user: User, user_agent: str | None = None
    ) -> tuple[str, RefreshSession]:
        """Issue a new refresh token + session for a user.

        Returns (raw_token, session_row). The caller must set the raw token
        as an HttpOnly cookie. Flush only — caller commits.
        """
        raw = generate_refresh_token()
        hashed = hash_refresh_token(raw)
        now = _utcnow()
        session = RefreshSession(
            user_id=user.id,
            token_hash=hashed,
            created_at=now,
            expires_at=now + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS),
            user_agent=user_agent,
        )
        self.repo.create(session)
        return raw, session

    # ------------------------------------------------------------------
    # Refresh (rotate)
    # ------------------------------------------------------------------

    def refresh_access_token(
        self, raw_token: str, user_agent: str | None = None
    ) -> tuple[str, User, str]:
        """Validate a refresh token, rotate it, and return a new access token.

        Returns (new_access_token, user, new_raw_refresh_token).

        Raises 401 if the token is invalid, expired, or revoked.
        Raises 401 with special audit if token reuse is detected.
        """
        hashed = hash_refresh_token(raw_token)
        session = self.repo.get_by_token_hash(hashed)

        if session is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid refresh token",
            )

        now = _utcnow()

        # --- Reuse detection ---
        if session.revoked_at is not None:
            # This already-revoked token is being reused — likely stolen.
            # Revoke ALL sessions for this user and force re-login.
            self.repo.revoke_all_for_user(session.user_id, now)
            _audit_log(
                self.db,
                action="refresh_token_reuse_detected",
                entity_id=session.user_id,
                details=f"Refresh token reuse detected (session_id={session.id}). "
                        "All sessions invalidated.",
            )
            self.db.commit()
            logger.warning(
                "Refresh token reuse detected: user_id=%s, session_id=%s",
                session.user_id,
                session.id,
            )
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token has been revoked. All sessions invalidated.",
            )

        # --- Expiry check ---
        if _to_aware_utc(session.expires_at) < now:
            self.repo.revoke(session, now)
            self.db.commit()
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Refresh token expired",
            )

        # --- User state check ---
        user = self.user_repo.get_by_id(str(session.user_id))
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User not found",
            )
        if user.status == "suspended":
            self.repo.revoke(session, now)
            self.db.commit()
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Account suspended",
            )

        # --- Rotate: revoke old, issue new ---
        self.repo.revoke(session, now)
        raw_new, new_session = self.issue_session(user, user_agent)
        self.repo.mark_replaced(session, new_session.id)

        access_token = create_access_token(
            subject=str(user.id),
            role=user.role,
            token_version=user.token_version or 0,
        )

        _audit_log(
            self.db,
            action="refresh_token_rotated",
            actor_user_id=user.id,
            entity_id=session.id,
            details=f"Refresh token rotated (new session_id={new_session.id}).",
        )

        # No commit — caller (router) owns the transaction.
        return access_token, user, raw_new

    # ------------------------------------------------------------------
    # Revoke (flush only — caller commits)
    # ------------------------------------------------------------------

    def revoke_session(self, raw_token: str, expected_user_id) -> bool:
        """Revoke a single refresh session (normal logout). Flush only.

        Returns True if the session was revoked (or was already revoked).
        Returns False when the token is not found OR when the owner check
        fails — the caller (router) maps to 401 / 403 respectively.

        The owner check is defense-in-depth: the HttpOnly cookie mitigates the
        practical risk, but the primitive is now safe to call from a different
        trust boundary.
        """
        hashed = hash_refresh_token(raw_token)
        session = self.repo.get_by_token_hash(hashed)
        if session is None:
            return False
        if str(session.user_id) != str(expected_user_id):
            _audit_log(
                self.db,
                action="session_revoke_owner_mismatch",
                actor_user_id=expected_user_id,
                entity_id=session.user_id,
                details=(
                    f"Owner mismatch: expected_user_id={expected_user_id}, "
                    f"actual_user_id={session.user_id}, session_id={session.id}."
                ),
            )
            logger.warning(
                "refresh session revoke: owner mismatch, "
                "expected_user_id=%s actual_user_id=%s session_id=%s",
                expected_user_id, session.user_id, session.id,
            )
            return False
        if session.revoked_at is None:
            self.repo.revoke(session, _utcnow())
        _audit_log(
            self.db,
            action="session_revoked",
            actor_user_id=expected_user_id,
            entity_id=session.id,
            details="Refresh session revoked (normal logout).",
        )
        return True

    def revoke_all_for_user(self, user_id) -> None:
        """Revoke all active refresh sessions. Flush only."""
        self.repo.revoke_all_for_user(user_id, _utcnow())
        _audit_log(
            self.db,
            action="all_sessions_revoked",
            entity_id=user_id,
            details="All active refresh sessions revoked.",
        )
