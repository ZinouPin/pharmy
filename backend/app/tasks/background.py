"""Background task dispatchers.

Phase F9.2 / P1-3 fix: serial notification fan-out inside the request
thread blocks the patient's create-request call on N pharmacist SSE
publishes (each with up to 1s timeout). At 1,000 matching pharmacists
x 5 SSE connections, worst-case is 5,000s blocked. The fan-out is
moved to a daemon thread that opens its own DB session (the request
thread's session is closed by the time the fan-out fires) and runs
the loop off the request handler.
"""
import logging
import threading
from typing import Callable

from app.database.session import SessionLocal

logger = logging.getLogger(__name__)


# Test hook: tests can set this to True to run the dispatcher
# synchronously on the request thread, preserving the test contract
# (a single shared in-memory SQLite session visible to the test).
# In production this stays False — the daemon thread is the whole
# point of the P1-3 fix.
_run_synchronously: bool = False


def set_run_synchronously(value: bool) -> None:
    """Toggle synchronous execution of background tasks.

    Used by the test suite: the per-test in-memory SQLite engine is
    bound to a StaticPool, and opening a fresh SessionLocal on a
    daemon thread points at a different (empty) in-memory database.
    Running synchronously preserves the test contract (notifications
    land in the same session the test can query).
    """
    global _run_synchronously
    _run_synchronously = value


def is_run_synchronously() -> bool:
    """Return whether the dispatcher is in synchronous (test) mode."""
    return _run_synchronously


def run_in_background(target):
    """Fire-and-forget background execution.

    The daemon thread inherits no FastAPI request context. The caller
    must close over the values the target needs (db session MUST be
    re-opened inside the target - the request-thread session is closed
    by the time this runs).

    Errors are caught and logged; the thread never raises into the
    caller (it's already returned the 201 to the patient).
    """
    if _run_synchronously:
        # Test path: run inline so the test's session is used.
        try:
            target()
        except Exception:
            logger.exception("background task failed")
        return

    def _wrapper():
        try:
            target()
        except Exception:
            logger.exception("background task failed")

    t = threading.Thread(target=_wrapper, daemon=True)
    t.start()

