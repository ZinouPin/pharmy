"""Health & readiness probes.

Two endpoints, two semantics:

  GET /health/live  — liveness: is the process alive and the scheduler up?
    Returns 200 unless the worker itself is wedged (the LB uses this to
    decide whether to restart the pod). Never touches the DB, so a DB
    outage does NOT take the pod down (that's /health/ready's job).

  GET /health/ready — readiness: can this instance serve real traffic?
    Runs SELECT 1, checks the DB is at the latest migration head, and checks
    the scheduler is running. Returns 200 only if all pass; 503 otherwise.
    The LB uses this to decide whether to route traffic to the pod.
"""
import logging
import os

from sqlalchemy import text

from app.database.session import engine

logger = logging.getLogger(__name__)


def _expected_heads() -> set[str]:
    """Return the set of head revisions from the Alembic ScriptDirectory.

    Phase 14 (O7) — reads the migration tree DYNAMICALLY instead of a
    hand-maintained constant, so shipping a new migration never requires
    editing a hardcoded set (eliminating the H4 drift risk).
    """
    from alembic.config import Config
    from alembic.script import ScriptDirectory

    here = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    cfg = Config()
    cfg.set_main_option("script_location", os.path.join(here, "alembic"))
    sd = ScriptDirectory.from_config(cfg)
    return set(sd.get_heads())


def db_ok() -> bool:
    """SELECT 1 against the configured engine. Never raises."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:  # noqa: BLE001
        logger.error("health: DB check failed: %s", exc)
        return False


def migration_ok() -> tuple[bool, str]:
    """True iff alembic_version.version_num is one of the current heads.

    The expected heads are read from the Alembic ScriptDirectory at call time
    (Phase 14 O7) — no hand-maintained constant to forget to update. If a
    deploy forgot to run `alembic upgrade head`, this probe fails and the LB
    stops routing traffic to the stale instance.
    """
    expected = _expected_heads()
    try:
        with engine.connect() as conn:
            row = conn.execute(
                text("SELECT version_num FROM alembic_version")
            ).fetchone()
        if row is None:
            return False, "alembic_version table empty"
        current = row[0]
        if current not in expected:
            return False, f"DB head {current!r} != expected {sorted(expected)!r}"
        return True, current
    except Exception as exc:  # noqa: BLE001
        logger.error("health: migration check failed: %s", exc)
        return False, f"error: {exc}"


def scheduler_ok() -> tuple[bool, str]:
    """True iff the in-process scheduler is enabled and running."""
    from app.scheduler import scheduler_status

    status = scheduler_status()
    if not status.get("enabled"):
        return True, "disabled"  # a disabled scheduler is a valid config, not a fault
    running = bool(status.get("running"))
    return running, "running" if running else "not running"


def liveness() -> dict:
    return {"status": "ok", "scheduler": scheduler_ok()[1]}


def readiness() -> tuple[dict, int]:
    db = db_ok()
    mig_ok, mig_detail = migration_ok()
    sch_ok, sch_detail = scheduler_ok()
    all_ok = db and mig_ok and sch_ok
    body = {
        "status": "ok" if all_ok else "degraded",
        "checks": {
            "database": "ok" if db else "fail",
            "migrations": mig_detail,
            "scheduler": sch_detail,
        },
    }
    return body, (200 if all_ok else 503)
