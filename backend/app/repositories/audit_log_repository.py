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
