"""CLI runner for the request expiration job.

Usage (from the backend/ directory so `app.*` is importable):

    python scripts/run_expiration_job.py

Prints "Expired N requests" and exits 0. Suitable for a cron/systemd timer:

    */15 * * * * cd /path/to/backend && python scripts/run_expiration_job.py
"""

import sys

# Ensure the backend project root (parent of scripts/) is importable when this
# file is executed directly (e.g. `python scripts/run_expiration_job.py`).
import os
import pathlib

_ROOT = str(pathlib.Path(__file__).resolve().parent.parent)
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)

from app.tasks.request_expiration import run_expiration_job  # noqa: E402


def main() -> int:
    count = run_expiration_job()
    print(f"Expired {count} requests")
    return 0


if __name__ == "__main__":
    sys.exit(main())
