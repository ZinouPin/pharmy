from sqlalchemy import delete, func
from datetime import datetime
from sqlalchemy.orm import Session

from app.models.notification import Notification
from app.repositories._uuidutil import to_uuid


class NotificationRepository:
    """Database access layer for Notification. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``. The owning
    SERVICE is responsible for ``commit()``/``rollback()`` so a single business
    operation maps to exactly one transaction (see Phase 8).
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(self, notification: Notification) -> Notification:
        """Insert a notification row (flush only; caller commits).

        Notifications are side-effects of business operations and must persist
        with (or roll back with) the caller's transaction, so a failed parent
        operation never leaves orphaned notifications behind. The caller
        (NotificationService) flushes inside a savepoint and swallows failures.
        """
        self.db.add(notification)
        self.db.flush()
        return notification

    def get_by_id(self, notification_id) -> Notification | None:
        nid = to_uuid(notification_id)
        if nid is None:
            return None
        return (
            self.db.query(Notification)
            .filter(Notification.id == nid)
            .first()
        )

    def list_for_user(
        self,
        user_id,
        limit: int = 100,
        offset: int = 0,
    ) -> list[Notification]:
        """A user's notifications, newest first, paginated. ORM objects only."""
        uid = to_uuid(user_id)
        return (
            self.db.query(Notification)
            .filter(Notification.user_id == uid)
            .order_by(Notification.created_at.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )

    def mark_as_read(self, notification: Notification) -> Notification:
        notification.is_read = True
        self.db.flush()
        return notification

    def mark_all_read_for_user(self, user_id) -> int:
        """Phase 18 — flip every unread notification owned by ``user_id`` to
        read in a single SQL UPDATE. Returns the number of rows affected.
        Flush-only; the caller (service) commits the transaction.
        """
        from app.models.notification import Notification as _N

        uid = to_uuid(user_id)
        result = (
            self.db.query(_N)
            .filter(
                _N.user_id == uid,
                _N.is_read.is_(False),
            )
            .update(
                {_N.is_read: True},
                synchronize_session=False,
            )
        )
        return result or 0

    def count_unread(self, user_id) -> int:
        uid = to_uuid(user_id)
        return (
            self.db.query(func.count(Notification.id))
            .filter(
                Notification.user_id == uid,
                Notification.is_read.is_(False),
            )
            .scalar()
            or 0
        )

    def delete_read_older_than(self, before: datetime) -> int:
        """Purge READ notifications older than `before` (flush only; caller commits).

        Phase 12 O11 — keeps the notifications table bounded. Only READ rows
        are removed so unread items a user has not seen are never lost.
        """
        return (
            self.db.query(Notification)
            .filter(
                Notification.is_read.is_(True),
                Notification.created_at < before,
            )
            .delete(synchronize_session=False)
        )
