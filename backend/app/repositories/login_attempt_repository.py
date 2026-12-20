from datetime import datetime

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.login_attempt import LoginAttempt


class LoginAttemptRepository:
    """Database access layer for LoginAttempt. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``. The owning
    service (AuthService) is responsible for ``commit()``/``rollback()``.
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(self, attempt: LoginAttempt) -> LoginAttempt:
        self.db.add(attempt)
        self.db.flush()
        return attempt

    def count_recent_failures_by_ip(
        self, ip_hash: str, since: datetime
    ) -> int:
        return (
            self.db.query(func.count(LoginAttempt.id))
            .filter(
                LoginAttempt.ip_hash == ip_hash,
                LoginAttempt.success.is_(False),
                LoginAttempt.created_at >= since,
            )
            .scalar()
            or 0
        )

    def count_recent_failures_by_identifier(
        self, identifier: str, since: datetime
    ) -> int:
        return (
            self.db.query(func.count(LoginAttempt.id))
            .filter(
                LoginAttempt.identifier == identifier,
                LoginAttempt.success.is_(False),
                LoginAttempt.created_at >= since,
            )
            .scalar()
            or 0
        )

    def delete_older_than(self, before: datetime) -> int:
        """Purge attempt rows older than `before` (flush only; caller commits).

        Keeps the table bounded. Intended to be called by a periodic job; safe
        to call opportunistically since old rows no longer affect the limiter.
        """
        return (
            self.db.query(LoginAttempt)
            .filter(LoginAttempt.created_at < before)
            .delete(synchronize_session=False)
        )

    def clear_failures_for_identifier(self, identifier: str) -> int:
        """Delete recent FAILED attempts for `identifier` (flush only; caller commits).

        Phase 14 (O5) — called on every successful login so an attacker cannot
        prime N-1 failures against a victim and wait for the victim's own typo
        to trip the lockout. A successful auth proves the real user knows the
        password, so any preceding failures in the window are no longer
        evidence of an attack against this account.
        """
        return (
            self.db.query(LoginAttempt)
            .filter(
                LoginAttempt.identifier == identifier,
                LoginAttempt.success.is_(False),
            )
            .delete(synchronize_session=False)
        )
