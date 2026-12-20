import logging
import uuid

from sqlalchemy.orm import Session

from app.models.audit_log import AuditLog
from app.repositories.audit_log_repository import AuditLogRepository
from app.repositories.user_repository import UserRepository
from app.schemas.audit_log import AuditLogRead

logger = logging.getLogger(__name__)

# --- entity type constants (used by integration points) ---
ENTITY_USER = "user"
ENTITY_MEDICATION_REQUEST = "medication_request"
ENTITY_PHARMACY_RESPONSE = "pharmacy_response"
ENTITY_PHARMACY = "pharmacy_profile"
ENTITY_PHOTO_PURGE = "photo_purge"
ENTITY_PHOTO_SWEEP = "photo_sweep"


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
        self.user_repo = UserRepository(db)

    def log_action_and_publish(
        self,
        action: str,
        entity_type: str,
        actor_user_id=None,
        entity_id=None,
        details: str | None = None,
    ) -> AuditLog | None:
        """Convenience: log_action + publish the event to the admin bus.

        Identical contract to ``log_action`` (savepoint, swallow
        failures). The publish runs AFTER the audit row is flushed
        and ONLY if the log row was successfully created — a missing
        audit row should never produce a phantom admin event. The
        publish itself is also best-effort: a bus failure must never
        roll back the caller's transaction.

        The ``event_payload`` carried on the SSE frame is a thin
        envelope — the admin's historical page re-derives the full
        event from the audit row when it materialises the feed, so
        this live notification only needs ``kind`` (derived from
        ``action``) and a couple of human-readable strings.
        """
        log = self.log_action(
            action=action,
            entity_type=entity_type,
            actor_user_id=actor_user_id,
            entity_id=entity_id,
            details=details,
        )
        if log is None:
            return None
        try:
            from app.core.admin_events import (
                AdminEventEnvelope,
                admin_bus,
            )
            from app.services.admin_operations_service import (
                AUDIT_ACTION_TO_KIND,
                EVENT_TITLE_BY_KIND,
            )

            kind = AUDIT_ACTION_TO_KIND.get(action, "pharmacist_response_yes")
            title = EVENT_TITLE_BY_KIND.get(kind, action)
            admin_bus.publish(
                AdminEventEnvelope(
                    type="admin_event",
                    payload={
                        "id": f"audit:{log.id}",
                        "kind": kind,
                        "title": title,
                        "description": (details or title),
                        "request_id": (
                            str(entity_id)
                            if entity_type == "medication_request" and entity_id is not None
                            else None
                        ),
                        "request_type": None,
                        "pharmacy_name": None,
                        "assigned_pharmacist": None,
                        "actor_name": None,
                        "occurred_at": log.created_at.isoformat(),
                    },
                )
            )
        except Exception:  # noqa: BLE001
            # Best-effort: a publish failure must never roll back the
            # caller's business transaction.
            pass
        return log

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
        # One batched actor lookup per page (never N+1) — same pattern
        # as the admin-operations timeline materialisation.
        actor_ids = {
            r.actor_user_id for r in rows if r.actor_user_id is not None
        }
        actor_names: dict[str, str] = {}
        if actor_ids:
            actor_names = {
                str(u.id): u.name
                for u in self.user_repo.get_many_by_id(actor_ids)
            }
        out: list[AuditLogRead] = []
        for r in rows:
            dto = AuditLogRead.model_validate(r)
            dto.actor_name = (
                actor_names.get(str(r.actor_user_id))
                if r.actor_user_id is not None
                else None
            )
            out.append(dto)
        return out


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
