from sqlalchemy.orm import Session

from app.models.push_subscription import PushSubscription
from app.repositories._uuidutil import to_uuid


class PushSubscriptionRepository:
    """Database access for Web Push subscriptions. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``/``delete()``.
    The owning SERVICE/ROUTER commits (mirrors NotificationRepository).
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def list_for_user(self, user_id) -> list[PushSubscription]:
        uid = to_uuid(user_id)
        return (
            self.db.query(PushSubscription)
            .filter(PushSubscription.user_id == uid)
            .order_by(PushSubscription.created_at.desc())
            .all()
        )

    def get_by_endpoint(self, endpoint: str) -> PushSubscription | None:
        return (
            self.db.query(PushSubscription)
            .filter(PushSubscription.endpoint == endpoint)
            .first()
        )

    def upsert(
        self,
        user_id,
        endpoint: str,
        p256dh: str,
        auth: str,
        user_agent: str = "",
    ) -> PushSubscription:
        """Insert or move a subscription row (flush only; caller commits).

        The ``endpoint`` is globally unique: re-subscribing the same browser
        endpoint (e.g. after a user switch on a shared device) moves the row
        to the latest user and refreshes the keys.
        """
        from app.models.push_subscription import PushSubscription as _PS

        existing = self.get_by_endpoint(endpoint)
        if existing is not None:
            existing.user_id = to_uuid(user_id)
            existing.p256dh = p256dh
            existing.auth = auth
            existing.user_agent = user_agent or ""
            self.db.flush()
            return existing
        row = _PS(
            user_id=to_uuid(user_id),
            endpoint=endpoint,
            p256dh=p256dh,
            auth=auth,
            user_agent=user_agent or "",
        )
        self.db.add(row)
        self.db.flush()
        return row

    def delete_by_endpoint_for_user(self, user_id, endpoint: str) -> bool:
        uid = to_uuid(user_id)
        row = (
            self.db.query(PushSubscription)
            .filter(
                PushSubscription.user_id == uid,
                PushSubscription.endpoint == endpoint,
            )
            .first()
        )
        if row is None:
            return False
        self.db.delete(row)
        self.db.flush()
        return True

    def delete_by_endpoint(self, endpoint: str) -> bool:
        """Remove a dead endpoint regardless of owner (410/404 cleanup)."""
        row = self.get_by_endpoint(endpoint)
        if row is None:
            return False
        self.db.delete(row)
        self.db.flush()
        return True
