import logging
from typing import Any

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.notification_bus import NotificationBus, NotificationEvent, bus
from app.core.timeutil import utcnow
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


class NotificationService:
    """Orchestrates in-app notifications for users."""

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
    ) -> Notification | None:
        """Create a notification. Best-effort: never raises to the caller.

        Notifications are side-effects of business operations (a pharmacist
        responding, a request being fulfilled). They are written inside a
        SAVEPOINT via flush() (no commit) so that:

          * a notification failure never poisons — and never commits or rolls
            back — the caller's transaction;
          * notifications persist together with the parent business operation
            and are rolled back atomically if the parent operation fails.

        On a successful create, ALSO publishes a ``notification`` event to
        the in-process pub/sub so any open SSE connection for this user
        receives a real-time push. If the bus isn't wired (e.g. tests), or
        the user has no active subscriber, this is a silent no-op — the
        DB row is the source of truth and the next poll catches up.

        Any DB error is logged and swallowed.
        """
        notification = Notification(
            user_id=user_id,
            type=type_,
            title=title,
            message=message,
        )
        notification.created_at = utcnow()
        created: Notification | None = None
        try:
            with self.db.begin_nested():
                created = self.repo.create(notification)
        except Exception as exc:  # noqa: BLE001 - intentional best-effort
            # The savepoint has been rolled back by begin_nested()'s context
            # manager, isolating the failure from the caller's transaction.
            logger.warning(
                "Failed to create notification (user=%s type=%s): %s",
                user_id,
                type_,
                exc,
            )
            return None

        # Fire-and-forget push to any open SSE subscribers. We do this
        # AFTER the savepoint commits (the row exists, but the caller's
        # outer transaction hasn't committed yet). Subscribers will see
        # the event slightly before the row is visible to other DB
        # readers, but the SSE payload carries the same fields the
        # REST endpoint would return, so the client doesn't need a
        # follow-up read to render the notification card.
        if created is not None:
            cache.delete_unread_count(str(user_id))
            payload: dict[str, Any] = {
                "id": str(created.id),
                "type": created.type,
                "title": created.title,
                "message": created.message,
                "is_read": bool(created.is_read),
                "created_at": created.created_at.isoformat()
                if created.created_at
                else None,
            }
            logger.info(
                "SSE notify user=%s notification=%s created_at=%s",
                user_id,
                created.id,
                payload["created_at"],
            )
            try:
                self.event_bus.publish(
                    str(user_id),
                    NotificationEvent(type="notification", payload=payload),
                )
            except Exception as exc:  # noqa: BLE001 - best-effort
                logger.warning(
                    "SSE publish failed for user=%s: %s", user_id, exc
                )
        return created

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
