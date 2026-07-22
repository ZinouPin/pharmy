from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog


class AuditLogRepository:
    """Database access layer for AuditLog. No business logic.

    Audit logs are append-only: there are intentionally no update or
    delete methods on this repository.
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create_log(self, log: AuditLog) -> AuditLog:
        """Insert a new audit log row.

        NOTE: this method does NOT commit. Audit logging is a side-effect of a
        business operation and must persist together with (or roll back with)
        the caller's transaction. The caller (AuditLogService) opens a
        savepoint, flushes the row, and swallows any failure so a logging
        problem never commits or rolls back the parent business operation.
        """
        self.db.add(log)
        self.db.flush()
        return log

    def list_logs(self, limit: int = 100, offset: int = 0) -> list[AuditLog]:
        """All audit logs, newest first, paginated. ORM objects only."""
        return (
            self.db.query(AuditLog)
            .order_by(AuditLog.created_at.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )

    def list_by_entity(
        self, entity_type: str, entity_id, limit: int = 200
    ) -> list[AuditLog]:
        """Audit rows for a single entity (request, response, user, etc.).

        Used by the admin operations dashboard to render the
        per-request timeline (status transitions, acceptances, reviews).
        Newest first; bounded by ``limit`` (default 200 — the longest
        possible timeline is the request + accept + confirm + undo +
        redact chain, well under 20 rows even with retries).
        """
        from app.repositories._uuidutil import to_uuid

        eid = to_uuid(entity_id)
        if eid is None:
            return []
        return (
            self.db.query(AuditLog)
            .filter(
                AuditLog.entity_type == entity_type,
                AuditLog.entity_id == eid,
            )
            .order_by(AuditLog.created_at.asc())
            .limit(limit)
            .all()
        )

    def list_by_kinds(
        self,
        kinds: list[str],
        entity_type: str | None,
        date_from,
        date_to,
        limit: int = 200,
        offset: int = 0,
    ) -> list[AuditLog]:
        """List audit rows by action filter + optional entity_type + date window.

        Used by the operations feed to materialise historical events
        from the immutable audit log. The ``action IN (:kinds)`` filter
        is the primary index lookup; the date range narrows the scan
        when one is provided.
        """
        if not kinds:
            return []
        query = self.db.query(AuditLog).filter(
            AuditLog.action.in_(kinds),
            AuditLog.created_at >= date_from,
            AuditLog.created_at <= date_to,
        )
        if entity_type is not None:
            query = query.filter(AuditLog.entity_type == entity_type)
        return (
            query.order_by(AuditLog.created_at.desc())
            .offset(offset)
            .limit(limit)
            .all()
        )
