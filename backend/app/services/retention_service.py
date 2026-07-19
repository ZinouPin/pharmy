"""Data retention cleanup (Phase 12 O11, F9.2).

Bounds the growth of:
  * login_attempts — purges rows older than LOGIN_ATTEMPT_RETENTION_SECONDS.
  * notifications  — purges READ rows older than NOTIFICATION_RETENTION_SECONDS.
  * upload_attempts — purges rows older than UPLOAD_ATTEMPT_RETENTION_SECONDS.
  * prescription images — deletes the on-disk file (NOT the DB row) for any
    ``medication_request`` older than ``PRESCRIPTION_IMAGE_RETENTION_SECONDS``.
    The 410 Gone branch on ``/requests/{id}/image`` then fires.

Single-transaction, flush-only repos; this service owns the commit. Failures
roll back and propagate to the caller (the scheduler swallows them but counts
the failure). The prescription-image sweep runs OUTSIDE the DB transaction
(file I/O) and writes one audit row per successful deletion, each in its own
savepoint so a single bad row can't poison the whole sweep.
"""
import logging
from datetime import datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.core.config import settings
from app.core.storage import get_storage
from app.models.medication_request import MedicationRequest
from app.repositories.login_attempt_repository import LoginAttemptRepository
from app.repositories.notification_repository import NotificationRepository
from app.repositories.upload_attempt_repository import UploadAttemptRepository
from app.services.audit_log_service import ENTITY_MEDICATION_REQUEST, AuditLogService

logger = logging.getLogger(__name__)


class RetentionService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.attempts = LoginAttemptRepository(db)
        self.notifications = NotificationRepository(db)
        self.upload_attempts = UploadAttemptRepository(db)
        self.audit = AuditLogService(db)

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
            "prescription_images": 0,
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
        # Prescription image sweep runs AFTER the DB commit — it's file I/O
        # and writes one audit row per deletion in its own savepoint so a
        # single bad row can't poison the whole sweep.
        result["prescription_images"] = self._sweep_prescription_images(now)
        if any(result.values()):
            logger.info(
                "retention cleanup: deleted %s login_attempts, %s notifications, "
                "%s upload_attempts, %s prescription_images",
                result["login_attempts"],
                result["notifications"],
                result["upload_attempts"],
                result["prescription_images"],
            )
        return result

    def _sweep_prescription_images(self, now: datetime) -> int:
        """Delete on-disk prescription photos older than the retention window.

        The DB row is NEVER touched — only the file bytes. The
        ``/requests/{id}/image`` route returns 410 Gone once the file is gone,
        so the user still gets a clear "photo was auto-deleted" instead of a
        broken image. ``image_path`` is preserved on the row so the route can
        call ``storage.exists()`` to decide 410 vs 200.

        Each successful deletion writes an audit row (``action=
        "request_image_expired"``) in its own savepoint. A bad row (orphan
        file, permission error, etc.) does not stop the sweep.

        Returns the number of files actually removed. Returns 0 when
        ``PRESCRIPTION_IMAGE_RETENTION_SECONDS == 0`` (explicit off-switch).
        """
        retention = settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
        if retention <= 0:
            return 0
        cutoff = now - timedelta(seconds=retention)
        # Find candidates: rows whose image_path is non-empty, file is older
        # than the window, and the file still exists on disk.
        candidates = (
            self.db.query(MedicationRequest)
            .filter(MedicationRequest.image_path != "")
            .filter(MedicationRequest.image_path.isnot(None))
            .filter(MedicationRequest.created_at < cutoff)
            .all()
        )
        storage = get_storage()
        deleted = 0
        for req in candidates:
            key = req.image_path
            if not key or not storage.exists(key):
                continue
            try:
                storage.delete(key)
            except Exception as exc:
                logger.warning(
                    "prescription image retention: failed to delete %s for "
                    "request %s: %s",
                    key, req.id, exc,
                )
                continue
            # Audit each successful deletion in its own savepoint so a
            # downstream failure can't roll back earlier wins.
            try:
                with self.db.begin_nested():
                    self.audit.log_action(
                        action="request_image_expired",
                        entity_type=ENTITY_MEDICATION_REQUEST,
                        actor_user_id=None,
                        entity_id=req.id,
                        details="Prescription image auto-deleted by retention sweep.",
                    )
            except Exception as exc:
                logger.warning(
                    "prescription image retention: failed to write audit row "
                    "for request %s: %s",
                    req.id, exc,
                )
            deleted += 1
        if deleted:
            try:
                self.db.commit()
            except Exception as exc:
                logger.warning(
                    "prescription image retention: commit failed after %s "
                    "deletions: %s", deleted, exc,
                )
                self.db.rollback()
        return deleted
