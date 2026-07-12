"""Shared repository helpers."""
import uuid


def to_uuid(value):
    """Coerce str/UUID/None into a UUID (or None).

    Returns None for invalid/empty input so callers can treat a bad identifier
    as a simple miss (404) instead of an internal error. This normalization is
    needed because URL path params and JWT subjects arrive as strings, while
    Uuid(as_uuid=True) columns expect a uuid.UUID object on dialects (e.g.
    SQLite) that do not implicitly coerce strings.
    """
    if value is None:
        return None
    if isinstance(value, uuid.UUID):
        return value
    try:
        return uuid.UUID(str(value))
    except (ValueError, AttributeError, TypeError):
        return None
