"""Repository for the system_settings key/value table (Phase 14 O2).

Transaction-neutral (flush-only); the owning service commits.
"""
from sqlalchemy.orm import Session

from app.models.system_settings import SystemSetting


class SystemSettingsRepository:
    def __init__(self, db: Session) -> None:
        self.db = db

    def get(self, key: str) -> SystemSetting | None:
        return self.db.get(SystemSetting, key)

    def get_bool(self, key: str, default: bool = False) -> bool:
        row = self.get(key)
        if row is None:
            return default
        return row.value.lower() in {"true", "1", "yes", "on"}

    def upsert(self, key: str, value: str, updated_by=None) -> SystemSetting:
        """Insert or update a setting row (flush only; caller commits)."""
        row = self.get(key)
        if row is None:
            row = SystemSetting(key=key, value=value, updated_by=updated_by)
            self.db.add(row)
        else:
            row.value = value
            row.updated_by = updated_by
        self.db.flush()
        return row
