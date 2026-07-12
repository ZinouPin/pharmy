"""Data retention cleanup (Phase 12 O11).

Bounds the growth of:
  * login_attempts — purges rows older than LOGIN_ATTEMPT_RETENTION_SECONDS.
  * notifications  — purges READ rows older than NOTIFICATION_RETENTION_SECONDS.

Single-transaction, flush-only repos; this service owns the commit. Failures
roll back and propagate to the caller (the scheduler swallows them but counts
the failure).
"""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.config import settings
from app.repositories.login_attempt_repository import LoginAttemptRepository
from app.repositories.notification_repository import NotificationRepository
from app.repositories.upload_attempt_repository import UploadAttemptRepository

logger = logging.getLogger(__name__)


class RetentionService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.attempts = LoginAttemptRepository(db)
        self.notifications = NotificationRepository(db)
        self.upload_attempts = UploadAttemptRepository(db)

    def run(self) -> dict:
        """Purge aged rows. Returns a {table: count_deleted} summary.

        Commits once at the end. If any DB error occurs, rolls back and
        re-raises so the scheduler records a failure.
        """
        now = datetime.now(timezone.utc)
        result = {
            "login_attempts": 0,
            "notifications": 0,
            "upload_attempts": 0,
        }
        try:
            if settings.LOGIN_ATTEMPT_RETENTION_SECONDS > 0:
                cutoff = now - timedelta(
                    seconds=settings.LOGIN_ATTEMPT_RETENTION_SECONDS
                )
                result["login_attempts"] = self.attempts.delete_older_than(cutoff)

            if settings.NOTIFICATION_RETENTION_SECONDS > 0:
                cutoff = now - timedelta(
                    seconds=settings.NOTIFICATION_RETENTION_SECONDS
                )
                result["notifications"] = (
                    self.notifications.delete_read_older_than(cutoff)
                )

            if settings.UPLOAD_ATTEMPT_RETENTION_SECONDS > 0:
                cutoff = now - timedelta(
                    seconds=settings.UPLOAD_ATTEMPT_RETENTION_SECONDS
                )
                result["upload_attempts"] = (
                    self.upload_attempts.delete_older_than(cutoff)
                )
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        if any(result.values()):
            logger.info(
                "retention cleanup: deleted %s login_attempts, %s notifications, "
                "%s upload_attempts",
                result["login_attempts"],
                result["notifications"],
                result["upload_attempts"],
            )
        return result
