import logging
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.notification_bus import NotificationBus, bus
from app.core.notifications import (
    NotificationPayload,
    NotificationResult,
    get_providers,
)
from app.models.notification import Notification
from app.models.user import User
from app.repositories.notification_repository import NotificationRepository
from app.schemas.notification import NotificationRead
from app.services.cache_service import cache

logger = logging.getLogger(__name__)

# Notification type constants (used by integration points)
TYPE_RESPONSE_RECEIVED = "response_received"
TYPE_REQUEST_FULFILLED = "request_fulfilled"
TYPE_REQUEST_EXPIRED = "request_expired"
TYPE_NEW_REQUEST = "new_request"
# Phase 17 — two-step fulfilment notifications.
TYPE_ACCEPTANCE_PENDING = "acceptance_pending"
TYPE_FULFILLMENT_CONFIRMED = "fulfillment_confirmed"
TYPE_FULFILLMENT_REVERSED = "fulfillment_reversed"
TYPE_ACCEPTANCE_CANCELLED = "acceptance_cancelled"
# Manual review moderation notifications.
TYPE_MANUAL_REVIEW_APPROVED = "manual_review_approved"
TYPE_MANUAL_REVIEW_REJECTED = "manual_review_rejected"
TYPE_MANUAL_REVIEW_EXPIRED = "manual_review_expired"
# Compliance review moderation notifications.
TYPE_COMPLIANCE_REVIEW_APPROVED = "compliance_review_approved"
TYPE_COMPLIANCE_REVIEW_REJECTED = "compliance_review_rejected"
TYPE_COMPLIANCE_REVIEW_EXPIRED = "compliance_review_expired"
# Admin operations — request deleted by admin.
TYPE_REQUEST_DELETED_BY_ADMIN = "request_deleted_by_admin"


class NotificationService:
    """Thin orchestrator over the configured notification provider chain.

    The service is responsible for the READ path (list, unread count,
    mark read) and for the entry-point WRITE — :meth:`notify_user`. The
    actual delivery (DB write for in-app, SMS / email / push via
    additional providers) is delegated to the provider chain returned
    by :func:`app.core.notifications.get_providers`.

    Phase F8.6 Part 2: ``NotificationService`` no longer touches the
    ``notifications`` table directly. Every send goes through
    ``get_providers(self.db, self.event_bus).send(payload)`` which
    fans out to ``InAppProvider`` (always) and any additional
    providers (e.g. ``SmsProvider`` if ``NOTIFICATION_PROVIDERS=sms``
    or ``inapp,sms``). The current behaviour with the default
    ``NOTIFICATION_PROVIDERS=inapp`` is byte-identical to the pre-F8.6
    implementation: one DB row, one SSE push, one cache invalidation.
    """

    def __init__(
        self,
        db: Session,
        event_bus: NotificationBus | None = None,
    ) -> None:
        self.db = db
        self.repo = NotificationRepository(db)
        # Allow tests to inject a fresh bus; default to the process singleton.
        self.event_bus = event_bus if event_bus is not None else bus

    # --- write (fire-and-forget) ---

    def notify_user(
        self,
        user_id,
        type_: str,
        title: str,
        message: str,
        data: dict | None = None,
    ) -> Notification | None:
        """Fan the notification out to every configured provider.

        Returns the in-app :class:`Notification` ORM (when the in-app
        provider delivered) or ``None`` if every provider failed. The
        return value is unchanged from the pre-F8.6 contract.

        ``data`` carries entity-targeting context (e.g.
        ``{"request_id": "<uuid>"}``): persisted on the row as a JSON
        string and surfaced as a dict in the owner's SSE frame so the
        client can invalidate exactly the affected queries. Never
        rendered; never sent to any other user.

        Best-effort: the method NEVER raises. Provider failures are
        logged + returned in the result. The caller's transaction is
        NEVER poisoned (the in-app provider runs inside a savepoint so
        a DB write failure is isolated; the SMS stub returns
        ``delivered=False``).
        """
        payload = NotificationPayload(
            recipient_id=str(user_id),
            kind=type_,
            title=title,
            body=message,
            data=data,
        )
        try:
            result: NotificationResult = get_providers(
                db=self.db, event_bus=self.event_bus
            ).send(payload)
        except Exception as exc:  # noqa: BLE001 — belt + suspenders
            logger.warning(
                "Provider chain raised for user=%s type=%s: %s",
                user_id, type_, exc,
            )
            return None

        if not result.delivered:
            logger.warning(
                "Notification not delivered (user=%s type=%s detail=%s)",
                user_id, type_, result.detail,
            )
            return None
        return result.notification

    # --- read ---

    def get_notifications(
        self,
        user: User,
        limit: int = 100,
        offset: int = 0,
    ) -> list[NotificationRead]:
        rows = self.repo.list_for_user(str(user.id), limit=limit, offset=offset)
        return [NotificationRead.model_validate(r) for r in rows]

    def get_unread_count(self, user: User) -> int:
        uid = str(user.id)
        cached = cache.get_unread_count(uid)
        if cached is not None:
            return cached
        count = self.repo.count_unread(uid)
        cache.set_unread_count(uid, count)
        return count

    def mark_notification_read(
        self, notification_id: str, user: User
    ) -> Notification:
        notification = self.repo.get_by_id(notification_id)
        if notification is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Notification not found.",
            )
        # Users may access only their own notifications.
        if str(notification.user_id) != str(user.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this notification.",
            )
        updated = self.repo.mark_as_read(notification)
        # Repo is transaction-neutral (flush only); the service owns the commit.
        self.db.commit()
        cache.delete_unread_count(str(user.id))
        return updated

    def mark_all_read(self, user: User) -> int:
        """Flip every unread notification owned by ``user`` to read.

        Bulk UPDATE via the repository. Commits the transaction (the repository
        is flush-only by design). Returns the number of rows affected by the
        caller's optimistic-update reconciliation. Idempotent — an empty result
        just means the user has no unread items.
        """
        updated = self.repo.mark_all_read_for_user(str(user.id))
        self.db.commit()
        cache.delete_unread_count(str(user.id))
        return updated
