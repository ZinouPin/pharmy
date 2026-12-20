"""Timezone-safe datetime helpers.

SQLite silently strips tzinfo from DateTime(timezone=True) columns on
round-trip, so a value written as aware-UTC is read back naive. Comparing
such a value to an aware ``datetime.now(timezone.utc)`` raises TypeError.
These helpers make every timestamp comparison safe regardless of backend.
"""
from datetime import datetime, timezone


def to_aware_utc(dt: datetime) -> datetime:
    """Normalize a datetime to timezone-aware UTC (naive assumed UTC)."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def utcnow() -> datetime:
    """Aware UTC now (single source so tests/mocks have one place to patch)."""
    return datetime.now(timezone.utc)
