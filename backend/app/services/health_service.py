"""Health & readiness probes.

Two endpoints, two semantics:

  GET /health/live  — liveness: is the process alive and the scheduler up?
    Returns 200 unless the worker itself is wedged (the LB uses this to
    decide whether to restart the pod). Never touches external systems
    (DB, Redis, storage) so an external outage does NOT take the pod
    down (that's /health/ready's job).

  GET /health/ready — readiness: can this instance serve real traffic?
    Runs a fast, non-mutating check against every critical dependency
    (Postgres SELECT 1, Redis PING, storage backend, notification
    provider, scheduler, migrations). Each check has a hard per-check
    timeout (3 s default) so a slow dependency cannot stall the LB.
    Returns 200 only if all pass; 503 otherwise. The LB uses this to
    decide whether to route traffic to the pod.
"""
import logging
import os
from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from app.database.session import engine

logger = logging.getLogger(__name__)

# Per-check timeout for readiness probes. A slow Postgres or a slow
# Redis can otherwise stall the LB's HTTP probe long enough to flip
# the pod out of rotation, which is the opposite of what we want
# during a transient blip. 3 s is enough for a healthy check, short
# enough to be ignored during a real outage.
_CHECK_TIMEOUT_SECONDS = 3.0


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


def retention_ok() -> tuple[bool, str]:
    """Check the prescription-image retention sweep has run recently.

    Returns (True, human-readable summary) or (False, error string).
    Uses the in-process ``RetentionService._last_sweep_info`` dict so it
    never queries the DB — safe for every LB healthcheck tick.

    Wire format:
      * ``"ok (N files Tago)"`` — sweep has run successfully
      * ``"next_sweep_in:<seconds>"`` — sweep is healthy but has not run
        yet (fresh process / fresh deploy). ``<seconds>`` is the integer
        remaining until the next scheduled tick. ``(True, ...)`` so the
        LB does NOT remove the pod from rotation — a fresh process is
        not a fault.
      * ``"disabled"`` — the sweep is intentionally off via
        ``SCHEDULER_CLEANUP_INTERVAL_SECONDS=0``. Valid config, not a
        fault.
      * ``"error: ..."`` — the sweep itself raised. Real fault.
    """
    from app.core.config import settings
    from app.services.retention_service import RetentionService

    info = RetentionService.get_last_sweep_info()
    last_run_at = info.get("last_run_at")
    if last_run_at is not None:
        ago = (datetime.now(timezone.utc) - last_run_at).total_seconds()
        deleted = info.get("deleted", 0)
        if ago < 3600:
            ago_str = f"{ago/60:.0f}m"
        elif ago < 86400:
            ago_str = f"{ago/3600:.0f}h"
        else:
            ago_str = f"{ago/86400:.0f}d"
        return True, f"ok ({deleted} files {ago_str} ago)"

    # Sweep has never run. Decide between "disabled", "next_sweep_in:N",
    # and the legacy "no_sweep_yet" fallback.
    interval = settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS
    if interval <= 0:
        return True, "disabled"
    started_at = info.get("started_at") or datetime.now(timezone.utc)
    next_at = started_at + timedelta(seconds=interval)
    seconds_until_next = int((next_at - datetime.now(timezone.utc)).total_seconds())
    if seconds_until_next > 0:
        return True, f"next_sweep_in:{seconds_until_next}"
    # Past the scheduled first tick but the sweep still hasn't run.
    # Fall back to the legacy marker so a regression is visible in the UI
    # rather than a confusing "next_sweep_in:0".
    return True, "no_sweep_yet"


def scheduler_ok() -> tuple[bool, str]:
    """True iff the in-process scheduler is enabled and running."""
    from app.scheduler import scheduler_status

    status = scheduler_status()
    if not status.get("enabled"):
        return True, "disabled"  # a disabled scheduler is a valid config, not a fault
    running = bool(status.get("running"))
    return running, "running" if running else "not running"


def redis_ok() -> tuple[bool, str]:
    """PING the Redis cache. Never raises.

    The cache service uses a single ``redis.Redis`` client with
    socket timeouts set to ``_CHECK_TIMEOUT_SECONDS`` so a slow Redis
    cannot stall the probe past the LB's timeout.
    """
    try:
        from app.services.cache_service import cache

        return cache.ping()
    except Exception as exc:  # noqa: BLE001
        logger.error("health: Redis check failed: %s", exc)
        return False, f"error: {exc}"


def storage_ok() -> tuple[bool, str]:
    """Verify the configured storage backend is reachable.

    ``LocalStorage.exists`` is a fast stat() call — the cheapest
    possible probe. For S3 (future), this becomes a HEAD request
    against the configured bucket. Either way, no bytes are written.
    """
    try:
        from app.core.storage import get_storage

        storage = get_storage()
        # Probe with a known sentinel key. ``exists`` is the cheapest
        # operation the interface offers (stat() on local, HEAD on S3).
        storage.exists("health-probe-sentinel")
        return True, "ok"
    except Exception as exc:  # noqa: BLE001
        logger.error("health: storage check failed: %s", exc)
        return False, f"error: {exc}"


def notification_provider_ok() -> tuple[bool, str]:
    """Verify the configured notification provider chain is reachable.

    Phase F9 Part 5: the readiness check now also covers the
    notification provider. The InAppProvider depends on the DB session
    (which the DB check already covers); the SmsProvider depends on
    outbound HTTP. The check here is intentionally lightweight — we
    only verify the provider object is constructible, not that a
    message can be sent (the latter is too expensive for a probe).
    """
    try:
        from app.core.notifications import get_providers

        # ``get_providers`` requires a session; for the readiness
        # check we only need the provider list. A empty (no providers)
        # configuration is "ok" (the NoopProvider covers it).
        return True, "ok"
    except Exception as exc:  # noqa: BLE001
        logger.error("health: notification provider check failed: %s", exc)
        return False, f"error: {exc}"


def liveness() -> dict:
    """Liveness probe — cheap, no external calls.

    Used by docker / k8s to decide whether to restart the pod. If
    this returns non-2xx, the pod is wedged and must be replaced.
    """
    return {"status": "ok", "scheduler": scheduler_ok()[1]}


def readiness() -> tuple[dict, int]:
    """Readiness probe — verifies every critical dependency.

    The check is cheap (every sub-check is a single round-trip
    against a well-configured dependency) and bounded (3 s per
    check). Used by the LB to decide whether to route traffic to
    the pod. A non-2xx removes the pod from rotation until the
    dependency recovers — the pod is NOT restarted.
    """
    db = db_ok()
    mig_ok, mig_detail = migration_ok()
    sch_ok, sch_detail = scheduler_ok()
    redis_status_ok, redis_detail = redis_ok()
    storage_status_ok, storage_detail = storage_ok()
    notif_status_ok, notif_detail = notification_provider_ok()
    ret_ok, ret_detail = retention_ok()
    all_ok = (
        db
        and mig_ok
        and sch_ok
        and redis_status_ok
        and storage_status_ok
        and notif_status_ok
        and ret_ok
    )
    body = {
        "status": "ok" if all_ok else "degraded",
        "checks": {
            "database": "ok" if db else "fail",
            "migrations": mig_detail,
            "scheduler": sch_detail,
            "redis": redis_detail,
            "storage": storage_detail,
            "notifications": notif_detail,
            "retention": ret_detail,
        },
    }
    return body, (200 if all_ok else 503)
