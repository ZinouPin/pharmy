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
from app.repositories.refresh_session_repository import RefreshSessionRepository
from app.repositories.upload_attempt_repository import UploadAttemptRepository
from app.services.audit_log_service import ENTITY_MEDICATION_REQUEST, AuditLogService

logger = logging.getLogger(__name__)


class RetentionService:
    """Data retention sweep with process-wide last-run info.

    ``last_sweep_info`` is updated after every successful sweep run. It is
    per-process (safe for the single-worker production deployment) and
    provides a no-DB-query way for the health endpoint to report "when did
    the sweep last run and how many files did it delete."
    """

    _last_sweep_info: dict = {
        "last_run_at": None,
        "deleted": 0,
        "interval_seconds": 0,
        "started_at": None,
    }

    def __init__(self, db: Session) -> None:
        self.db = db
        self.attempts = LoginAttemptRepository(db)
        self.notifications = NotificationRepository(db)
        self.upload_attempts = UploadAttemptRepository(db)
        self.refresh_sessions = RefreshSessionRepository(db)
        self.audit = AuditLogService(db)
        # Lazy-init the process-wide "started_at" so the health endpoint can
        # report "next sweep in X" on a fresh deploy where the sweep has not
        # run yet. ``setdefault`` is a no-op on subsequent constructions
        # within the same process.
        if RetentionService._last_sweep_info["started_at"] is None:
            RetentionService._last_sweep_info["started_at"] = datetime.now(timezone.utc)

    @classmethod
    def get_last_sweep_info(cls) -> dict:
        """Return the last sweep summary: ``last_run_at`` (datetime or None)
        and ``deleted`` (total prescription images removed)."""
        return cls._last_sweep_info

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
            "refresh_sessions": 0,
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

            if settings.REFRESH_SESSION_RETENTION_SECONDS > 0:
                cutoff = now - timedelta(
                    seconds=settings.REFRESH_SESSION_RETENTION_SECONDS
                )
                result["refresh_sessions"] = (
                    self.refresh_sessions.delete_expired(cutoff)
                )
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise
        # Prescription image sweep runs AFTER the DB commit — it's file I/O
        # and writes one audit row per deletion in its own savepoint so a
        # single bad row can't poison the whole sweep.
        result["prescription_images"] = self._sweep_prescription_images(now)
        RetentionService._last_sweep_info = {
            "last_run_at": datetime.now(timezone.utc),
            "deleted": result["prescription_images"],
            "interval_seconds": settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS,
            "started_at": RetentionService._last_sweep_info.get("started_at")
            or datetime.now(timezone.utc),
        }
        if any(result.values()):
            logger.info(
                "retention cleanup: deleted %s login_attempts, %s notifications, "
                "%s upload_attempts, %s refresh_sessions, %s prescription_images",
                result["login_attempts"],
                result["notifications"],
                result["upload_attempts"],
                result["refresh_sessions"],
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

        P1-2 fix: the previous implementation loaded every matching row into
        memory in a single query with no LIMIT. At 1M users with a 24h
        retention window, a multi-day backlog could be hundreds of thousands
        of rows — OOM, long-running transactions, savepoint-exhaustion on
        Postgres (`max_pred_locks_per_transaction`). We now loop in batches
        of ``BATCH_SIZE`` and commit per batch, mirroring the pattern
        elsewhere in the codebase (e.g. ``get_expired_active_requests``).
        Each batch's commit is independent — a later batch failure preserves
        the audit trail of earlier batches.

        Returns the number of files actually removed. Returns 0 when
        ``PRESCRIPTION_IMAGE_RETENTION_SECONDS == 0`` (explicit off-switch).
        """
        retention = settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
        if retention <= 0:
            return 0
        cutoff = now - timedelta(seconds=retention)
        return self._sweep_batch(cutoff=cutoff, audit_action="request_image_expired",
                                 audit_detail="Prescription image auto-deleted by retention sweep.")

    def _sweep_batch(
        self,
        cutoff: datetime | None,
        audit_action: str,
        audit_detail: str,
    ) -> int:
        """Core batch-sweep loop for prescription image deletion.

        When *cutoff* is ``None``, ALL non-empty ``image_path`` rows are
        candidates (hard purge). When set, only rows whose ``created_at``
        is before the cutoff are considered (retention-stale sweep).

        Each successful deletion writes an audit row with the given
        *audit_action* and *audit_detail* in its own savepoint. A bad row
        (orphan file, permission error, etc.) does not stop the sweep.

        Returns the number of files actually removed.
        """
        BATCH_SIZE = 500
        storage = get_storage()
        deleted = 0
        while True:
            query = (
                self.db.query(MedicationRequest.id, MedicationRequest.image_path)
                .filter(MedicationRequest.image_path != "")
                .filter(MedicationRequest.image_path.isnot(None))
            )
            if cutoff is not None:
                query = query.filter(MedicationRequest.created_at < cutoff)
            query = query.order_by(MedicationRequest.created_at.asc()).limit(BATCH_SIZE)
            candidates = query.all()
            if not candidates:
                break
            batch_deleted = 0
            for req_id, key in candidates:
                if not key or not storage.exists(key):
                    continue
                try:
                    storage.delete(key)
                except Exception as exc:
                    logger.warning(
                        "prescription image sweep: failed to delete %s for "
                        "request %s: %s",
                        key, req_id, exc,
                    )
                    continue
                try:
                    with self.db.begin_nested():
                        self.audit.log_action(
                            action=audit_action,
                            entity_type=ENTITY_MEDICATION_REQUEST,
                            actor_user_id=None,
                            entity_id=req_id,
                            details=audit_detail,
                        )
                except Exception as exc:
                    logger.warning(
                        "prescription image sweep: failed to write audit row "
                        "for request %s: %s",
                        req_id, exc,
                    )
                batch_deleted += 1
            if batch_deleted:
                try:
                    self.db.commit()
                except Exception as exc:
                    logger.warning(
                        "prescription image sweep: commit failed after %s "
                        "deletions: %s", batch_deleted, exc,
                    )
                    self.db.rollback()
            deleted += batch_deleted
            if len(candidates) < BATCH_SIZE:
                break
        return deleted

    # --- admin-initiated photo purge (F11) ---

    def count_images(self) -> int:
        """Count all non-empty ``image_path`` rows on medication_requests."""
        return (
            self.db.query(MedicationRequest.id)
            .filter(MedicationRequest.image_path != "")
            .filter(MedicationRequest.image_path.isnot(None))
            .count()
        )

    def count_stale_images(self, now: datetime) -> int:
        """Count image_path rows older than the retention window."""
        retention = settings.PRESCRIPTION_IMAGE_RETENTION_SECONDS
        if retention <= 0:
            return 0
        cutoff = now - timedelta(seconds=retention)
        return (
            self.db.query(MedicationRequest.id)
            .filter(MedicationRequest.image_path != "")
            .filter(MedicationRequest.image_path.isnot(None))
            .filter(MedicationRequest.created_at < cutoff)
            .count()
        )

    def force_purge_all(self, now: datetime) -> int:
        """Delete ALL on-disk prescription images regardless of age.

        The DB rows are NEVER touched — only the file bytes. Each
        successful deletion writes an audit row with action
        ``admin_photo_purge``.

        Returns the number of files actually removed.
        """
        return self._sweep_batch(
            cutoff=None,
            audit_action="admin_photo_purge",
            audit_detail="Prescription image deleted by admin purge-all action.",
        )

    def force_sweep_stale(self, now: datetime) -> int:
        """Force the retention sweep on demand (same cutoff as the scheduler).

        The DB rows are NEVER touched — only the file bytes. Each
        successful deletion writes an audit row with action
        ``request_image_expired``.

        Returns the number of files actually removed.
        """
        return self._sweep_prescription_images(now)
