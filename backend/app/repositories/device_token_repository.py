from app.models.device_token import DeviceToken
from app.repositories._uuidutil import to_uuid


class DeviceTokenRepository:
    """Database access for native push device tokens. No business logic.

    Transaction-neutral: writes are ``add()``/``flush()``/``delete()``
    only. The owning SERVICE/ROUTER commits (mirrors
    PushSubscriptionRepository).
    """

    def __init__(self, db) -> None:
        self.db = db

    def list_for_user(self, user_id) -> list[DeviceToken]:
        uid = to_uuid(user_id)
        return (
            self.db.query(DeviceToken)
            .filter(DeviceToken.user_id == uid)
            .order_by(DeviceToken.created_at.desc())
            .all()
        )

    def get_by_token(self, token: str) -> DeviceToken | None:
        return (
            self.db.query(DeviceToken)
            .filter(DeviceToken.token == token)
            .first()
        )

    def upsert(
        self,
        user_id,
        platform: str,
        token: str,
        app_version: str = "",
    ) -> DeviceToken:
        """Insert or move a device row (flush only; caller commits)."""
        from app.models.device_token import DeviceToken as _DT

        existing = self.get_by_token(token)
        if existing is not None:
            existing.user_id = to_uuid(user_id)
            existing.platform = platform
            existing.app_version = app_version or ""
            self.db.flush()
            return existing
        row = _DT(
            user_id=to_uuid(user_id),
            platform=platform,
            token=token,
            app_version=app_version or "",
        )
        self.db.add(row)
        self.db.flush()
        return row

    def delete_token_for_user(self, user_id, token: str) -> bool:
        uid = to_uuid(user_id)
        row = (
            self.db.query(DeviceToken)
            .filter(
                DeviceToken.user_id == uid,
                DeviceToken.token == token,
            )
            .first()
        )
        if row is None:
            return False
        self.db.delete(row)
        self.db.flush()
        return True

    def delete_by_token(self, token: str) -> bool:
        """Remove a dead token regardless of owner (invalid-token cleanup)."""
        row = self.get_by_token(token)
        if row is None:
            return False
        self.db.delete(row)
        self.db.flush()
        return True

    def delete_all_for_user(self, user_id) -> int:
        """Remove every device row owned by ``user_id`` (logout-all path)."""
        uid = to_uuid(user_id)
        return (
            self.db.query(DeviceToken)
            .filter(DeviceToken.user_id == uid)
            .delete(synchronize_session=False)
        )
