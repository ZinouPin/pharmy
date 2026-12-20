from datetime import datetime

from sqlalchemy import update as sa_update
from sqlalchemy.orm import Session

from app.models.refresh_session import RefreshSession


class RefreshSessionRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def create(self, session: RefreshSession) -> RefreshSession:
        self.db.add(session)
        self.db.flush()
        return session

    def get_by_token_hash(self, token_hash: str) -> RefreshSession | None:
        return (
            self.db.query(RefreshSession)
            .filter(RefreshSession.token_hash == token_hash)
            .first()
        )

    def revoke(self, session: RefreshSession, now: datetime) -> None:
        session.revoked_at = now
        self.db.flush()

    def revoke_all_for_user(self, user_id, now: datetime) -> None:
        stmt = (
            sa_update(RefreshSession)
            .where(RefreshSession.user_id == user_id)
            .where(RefreshSession.revoked_at.is_(None))
            .values(revoked_at=now)
        )
        self.db.execute(stmt)
        self.db.flush()

    def mark_replaced(self, session: RefreshSession, replaced_by_id) -> None:
        session.replaced_by_id = replaced_by_id
        self.db.flush()

    def delete_expired(self, before: datetime) -> int:
        from sqlalchemy import delete as sa_delete

        stmt = sa_delete(RefreshSession).where(
            RefreshSession.expires_at < before
        )
        result = self.db.execute(stmt)
        self.db.flush()
        return result.rowcount or 0
