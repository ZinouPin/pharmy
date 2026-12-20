import logging

from sqlalchemy.orm import Session

from app.repositories.medication_request_repository import MedicationRequestRepository
from app.services.notification_service import (
    TYPE_REQUEST_EXPIRED,
    NotificationService,
)

logger = logging.getLogger(__name__)

# Exported so other modules (notification_service) can reference the same value.
REQUEST_EXPIRED_TITLE = "Request Expired"
REQUEST_EXPIRED_MESSAGE = "Your medication request expired."


class RequestExpirationService:
    """Expires active medication requests whose 24h window has elapsed.

    Designed to be invoked by any future scheduler (APScheduler / Celery beat /
    cron / Kubernetes CronJob) without code changes — the only entry point is
    :meth:`expire_requests`, which takes a session and returns a count.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = MedicationRequestRepository(db)

    def expire_requests(self) -> int:
        """Expire all due active requests in a single transaction.

        Single-transaction design (Phase 8 — one operation = one transaction):
        the atomic bulk UPDATE, best-effort per-patient notifications, and the
        batch audit record are all flushed within ONE transaction and committed
        once. Notifications are each savepoint-protected and swallowed on
        failure, so they cannot abort the expiration or leak orphan commits.

        Returns the count of expired requests. On any DB failure the
        transaction is rolled back and the error propagates to the caller.
        """
        from datetime import datetime, timezone

        now = datetime.now(timezone.utc)

        # 1. Find candidates (DB-filtered, not in-Python filtered).
        candidates = self.repo.get_expired_active_requests(now)
        if not candidates:
            logger.info("No medication requests to expire")
            return 0

        request_ids = [str(r.id) for r in candidates]

        try:
            # 2. Single atomic bulk UPDATE (flush only — no commit here).
            expired_count = self.repo.bulk_expire_requests(request_ids, now)

            # 3. Best-effort notifications. Each notify_user opens its own
            #    SAVEPOINT and swallows any failure, so these cannot raise into
            #    this transaction or roll it back.
            notification_service = NotificationService(self.db)
            for request in candidates:
                notification_service.notify_user(
                    user_id=request.patient_id,
                    type_=TYPE_REQUEST_EXPIRED,
                    title=REQUEST_EXPIRED_TITLE,
                    message=REQUEST_EXPIRED_MESSAGE,
                )

            # 4. Single commit of the expiration + notifications.
            self.db.commit()
        except Exception:
            # Only a bulk-UPDATE DB failure reaches here (notification failures
            # are swallowed inside their savepoints). Roll back the whole
            # transaction so nothing partially persists.
            self.db.rollback()
            logger.exception("Failed to expire medication requests; rolled back")
            raise

        logger.info("Expired %d medication requests", expired_count)
        # Phase F9.1 Part 3: business metric — bulk increment for the
        # batch expiration. Using ``inc(amount)`` so the counter
        # reflects the total number of requests, not the number of
        # times the function was called.
        try:
            from app.core.metrics import medication_requests_created_total

            if expired_count:
                medication_requests_created_total.labels(
                    status="expired"
                ).inc(expired_count)
        except Exception:  # noqa: BLE001
            pass
        return expired_count
