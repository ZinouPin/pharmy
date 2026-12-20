"""PostgreSQL distributed locking utilities.

Uses ``pg_try_advisory_xact_lock`` for lightweight, schema-free, cross-worker
mutual exclusion.  Locks are automatically released when the transaction ends
(commit or rollback), so no manual unlock is needed.
"""
import hashlib
import logging
from contextlib import contextmanager
from typing import Generator

from sqlalchemy import text
from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)


def _lock_id(name: str) -> int:
    """Deterministic 64-bit integer from a string name.

    PostgreSQL advisory lock IDs are signed 64-bit integers.
    We take the first 8 bytes of a SHA-256 hash.
    """
    raw = hashlib.sha256(name.encode("utf-8")).digest()[:8]
    return int.from_bytes(raw, "big", signed=True)


@contextmanager
def pg_try_advisory_lock(db: Session, lock_name: str) -> Generator[bool, None, None]:
    """Attempt to acquire a named PostgreSQL advisory lock.

    Yields ``True`` if the lock was acquired, ``False`` if another session
    already holds it.  The lock is automatically released when the calling
    transaction ends (``commit()`` or ``rollback()``) — there is no explicit
    unlock.

    Typical usage in scheduler jobs::

        with pg_try_advisory_lock(db, "expire_requests") as acquired:
            if not acquired:
                logger.info("expire_requests: lock held by another worker — skipping")
                return
            # do the work ...

    Use a SHORT-LIVED session for the lock check.  If the session is long-lived
    the lock may be held for an excessive duration, blocking other workers.
    """
    lock_id = _lock_id(lock_name)
    try:
        result = db.execute(
            text("SELECT pg_try_advisory_xact_lock(:lock_id)"),
            {"lock_id": lock_id},
        ).scalar()
        acquired = bool(result)
        yield acquired
    except Exception:
        logger.exception("advisory lock check failed for %r", lock_name)
        yield False
