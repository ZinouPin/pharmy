"""CLI runner for the data-retention cleanup job (Phase 12 O11).

Usage (from the backend/ directory so `app.*` is importable):

    python scripts/run_cleanup_job.py

Suitable for a single-host cron when the in-process scheduler is disabled
(multi-worker deployments):

    0 3 * * * cd /path/to/backend && python scripts/run_cleanup_job.py
"""
import os
import pathlib
import sys

_ROOT = str(pathlib.Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from app.services.retention_service import RetentionService  # noqa: E402
from app.database.session import SessionLocal  # noqa: E402


def main() -> int:
    db = SessionLocal()
    try:
        summary = RetentionService(db).run()
        print(
            f"Cleanup: deleted {summary['login_attempts']} login_attempts, "
            f"{summary['notifications']} notifications"
        )
        return 0
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main())
