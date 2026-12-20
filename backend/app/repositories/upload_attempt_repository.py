from datetime import datetime

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.upload_attempt import UploadAttempt


class UploadAttemptRepository:
    """Database access layer for UploadAttempt. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``. The owning
    SERVICE is responsible for ``commit()``/``rollback()`` so a single business
    operation maps to exactly one transaction (mirrors LoginAttemptRepository).
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(
        self,
        *,
        ip_hash: str | None,
        identifier: str,
        kind: str,
    ) -> UploadAttempt:
        """Record an upload attempt (flush only; caller commits/rolls back)."""
        attempt = UploadAttempt(
            ip_hash=ip_hash,
            identifier=identifier,
            kind=kind,
        )
        self.db.add(attempt)
        self.db.flush()
        return attempt

    def count_recent_by_ip(
        self, ip_hash: str | None, kind: str, since: datetime
    ) -> int:
        """Number of attempts from this hashed IP for ``kind`` since ``since``."""
        if ip_hash is None:
            return 0
        return (
            self.db.query(func.count(UploadAttempt.id))
            .filter(
                UploadAttempt.ip_hash == ip_hash,
                UploadAttempt.kind == kind,
                UploadAttempt.created_at >= since,
            )
            .scalar()
            or 0
        )

    def count_recent_by_identifier(
        self, identifier: str, kind: str, since: datetime
    ) -> int:
        """Number of attempts for this identifier + kind since ``since``."""
        return (
            self.db.query(func.count(UploadAttempt.id))
            .filter(
                UploadAttempt.identifier == identifier,
                UploadAttempt.kind == kind,
                UploadAttempt.created_at >= since,
            )
            .scalar()
            or 0
        )

    def delete_older_than(self, cutoff: datetime) -> int:
        """Purge rows older than ``cutoff`` (flush only; caller commits).

        Keeps the table bounded — hooked into the retention cleanup job.
        """
        result = (
            self.db.query(UploadAttempt)
            .filter(UploadAttempt.created_at < cutoff)
            .delete(synchronize_session=False)
        )
        self.db.flush()
        return result
