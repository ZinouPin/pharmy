"""Maintenance-mode controller (Phase 14 O2 — DB-backed, transactional).

The maintenance flag lives in the `system_settings` table (key
'maintenance_enabled'). This makes it:

  * TRANSACTIONAL with its audit row — the flag update and the audit insert
    share a single transaction. If the audit fails, the whole tx rolls back
    and the flag is unchanged (fixing Phase-13 C2).
  * DURABLE across process restarts and shared across workers (fixing the
    Phase-8 multi-worker limitation, Option B).

The previous in-memory singleton state is removed; there is no process-local
cache, so a read costs one indexed SELECT on a single-row table (cheap).
"""
import logging
from typing import Any

from sqlalchemy.orm import Session

from app.repositories.system_settings_repository import SystemSettingsRepository
from app.services.audit_log_service import AuditLogService

logger = logging.getLogger(__name__)

MAINTENANCE_KEY = "maintenance_enabled"


class MaintenanceService:
    """DB-backed maintenance mode controller."""

    def __init__(self, db: Session) -> None:
        self._db = db
        self._settings = SystemSettingsRepository(db)

    def is_enabled(self) -> bool:
        return self._settings.get_bool(MAINTENANCE_KEY, default=False)

    def _set(self, enabled: bool, actor_id: Any, action: str, details: str) -> None:
        """Atomically flip the flag AND write the audit row in one transaction.

        Order matters: write the audit row FIRST (savepoint-protected flush),
        then upsert the flag, then commit. If the audit flush raises, we
        abort before touching the flag — so no 'enabled without audit' state
        is ever possible. If the commit fails, both roll back together.
        """
        # Audit first (savepoint-isolated so a failure here is surfaced as an
        # exception to THIS method's caller, not swallowed).
        AuditLogService(self._db).log_action(
            action=action,
            entity_type="system",
            actor_user_id=actor_id,
            entity_id=None,
            details=details,
        )
        # Flag upsert (flush only).
        self._settings.upsert(
            MAINTENANCE_KEY, "true" if enabled else "false", updated_by=actor_id
        )
        # Single commit of audit + flag.
        self._db.commit()

    def enable_maintenance(self, actor_id: Any = None) -> None:
        self._set(
            True,
            actor_id,
            action="maintenance_enabled",
            details="Platform maintenance mode enabled by admin.",
        )

    def disable_maintenance(self, actor_id: Any = None) -> None:
        self._set(
            False,
            actor_id,
            action="maintenance_disabled",
            details="Platform maintenance mode disabled by admin.",
        )
