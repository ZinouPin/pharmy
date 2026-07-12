import logging
import uuid

from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.repositories.audit_log_repository import AuditLogRepository
from app.schemas.audit_log import AuditLogRead

logger = logging.getLogger(__name__)

# --- entity type constants (used by integration points) ---
ENTITY_USER = "user"
ENTITY_MEDICATION_REQUEST = "medication_request"
ENTITY_PHARMACY_RESPONSE = "pharmacy_response"
ENTITY_PHARMACY = "pharmacy_profile"


class AuditLogService:
    """Writes and reads immutable audit records.

    Audit logging is a side-effect of business operations. It is strictly
    best-effort: a failure here (e.g. table not yet migrated, DB hiccup) must
    NEVER break the parent business action — it must never commit, and above all
    never roll back, the caller's transaction. ``log_action`` therefore writes
    only via a savepoint-protected ``flush()`` (no explicit ``commit()``) and on
    any failure rolls back ONLY that savepoint, leaving the caller's pending
    work untouched.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = AuditLogRepository(db)

    # --- write (fire-and-forget) ---

    def log_action(
        self,
        action: str,
        entity_type: str,
        actor_user_id=None,
        entity_id=None,
        details: str | None = None,
    ) -> AuditLog | None:
        """Append an audit record. Best-effort: never raises to the caller.

        The insert runs inside a nested transaction (SAVEPOINT). On any failure
        only that savepoint is rolled back — the caller's own transaction is
        untouched, so its business commit (or rollback) proceeds exactly as the
        caller intended. We deliberately do NOT call ``self.db.commit()`` (that
        would prematurely persist the caller's pending work) and do NOT call
        ``self.db.rollback()`` (that would undo the caller's business action).

        The row becomes durable when the caller commits its own transaction. The
        error, if any, is recorded in the application logs.
        """
        # Normalize the flexible id args into UUIDs (or None) defensively. We
        # accept str/UUID so integration points can pass whatever they hold.
        actor_uuid = _to_uuid_or_none(actor_user_id)
        entity_uuid = _to_uuid_or_none(entity_id)

        log = AuditLog(
            actor_user_id=actor_uuid,
            action=action,
            entity_type=entity_type,
            entity_id=entity_uuid,
            details=details,
        )
        try:
            # SAVEPOINT so a failure cannot poison the caller's transaction.
            # flush() issues the INSERT without committing the outer txn.
            with self.db.begin_nested():
                self.db.add(log)
                self.db.flush()
            return log
        except Exception as exc:  # noqa: BLE001 - intentional best-effort
            # The savepoint has already been rolled back by begin_nested()'s
            # context manager on exit, isolating the failure from the caller's
            # transaction. We deliberately do NOT touch the outer session here
            # (no commit, no rollback) so the caller's business operation is
            # unaffected.
            logger.warning(
                "Failed to write audit log (action=%s entity_type=%s entity_id=%s): %s",
                action,
                entity_type,
                entity_uuid,
                exc,
            )
            return None

    # --- read (admin only) ---

    def get_logs(self, limit: int = 100, offset: int = 0) -> list[AuditLogRead]:
        rows = self.repo.list_logs(limit=limit, offset=offset)
        return [AuditLogRead.model_validate(r) for r in rows]


def _to_uuid_or_none(value):
    """Coerce str/UUID/None into a UUID or None. Returns None on bad input."""
    if value is None:
        return None
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except (ValueError, AttributeError, TypeError):
        return None
