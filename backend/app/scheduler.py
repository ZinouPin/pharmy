"""In-process scheduler for periodic background jobs.

Runs three jobs:
  * expire_requests — marks active medication requests whose 24h window has
    elapsed as 'expired' (atomic bulk UPDATE).
  * expire_manual_reviews — deletes pending-manual-review requests past
    their deadline and notifies the patient.
  * retention_cleanup — purges aged login_attempts and read notifications
    so the tables stay bounded (Phase 12 O11).

Both open their OWN short-lived DB session via SessionLocal and commit/roll
back independently of request sessions. Each run is instrumented with
Prometheus counters (Phase 12 O6) and a misfire_grace_time so a missed tick
under load is caught up rather than dropped.

============================================================================
PRODUCTION / MULTI-WORKER LIMITATION (unchanged from Phase 9)
============================================================================
With uvicorn --workers N each process runs its own scheduler, so each job
fires N times. Both jobs are idempotent (atomic UPDATE / DELETE guarded by a
WHERE clause), so duplicate runs are harmless but wasteful. For >1 worker,
set SCHEDULER_EXPIRE_INTERVAL_SECONDS=0 and SCHEDULER_CLEANUP_INTERVAL_SECONDS=0
to disable the in-process scheduler, and run one external trigger
(scripts/run_expiration_job.py and scripts/run_cleanup_job.py) from cron on a
single host.
============================================================================
"""
import logging
import time
from typing import Any

from apscheduler.schedulers.background import BackgroundScheduler
from apscheduler.triggers.interval import IntervalTrigger

from app.core.config import settings

logger = logging.getLogger(__name__)

# Module-level handle so scheduler_status() can report state.
_current_scheduler: BackgroundScheduler | None = None


def _run_with_metrics(job_name: str, fn) -> None:
    """Wrap a job: open session, run, record metrics + last-run, never raise."""
    from app.core.metrics import (
        scheduler_failures_total,
        scheduler_last_run_seconds,
        scheduler_runs_total,
    )
    from app.database.session import SessionLocal

    db = SessionLocal()
    scheduler_runs_total.labels(job=job_name).inc()
    scheduler_last_run_seconds.labels(job=job_name).set_to_current_time()
    try:
        fn(db)
    except Exception:
        scheduler_failures_total.labels(job=job_name).inc()
        # Transient DB errors must not take the scheduler down. The next tick
        # retries on a fresh transaction.
        logger.exception("scheduler: %s job failed", job_name)
        # Report to Sentry (no-op if Sentry not initialised).
        import sentry_sdk as _sentry_sdk
        _sentry_sdk.capture_exception()
    finally:
        db.close()


def _expire_requests_impl(db) -> None:
    from app.services.request_expiration_service import RequestExpirationService

    count = RequestExpirationService(db).expire_requests()
    if count:
        logger.info("scheduler: expired %d medication requests", count)


def _retention_cleanup_impl(db) -> None:
    from app.services.retention_service import RetentionService

    summary = RetentionService(db).run()
    logger.info("scheduler: retention cleanup %s", summary)


def _expire_requests_job() -> None:
    _run_with_metrics("expire_requests", _expire_requests_impl)


def _retention_cleanup_job() -> None:
    _run_with_metrics("retention_cleanup", _retention_cleanup_impl)


def _expire_manual_reviews_impl(db) -> None:
    from app.services.manual_review_service import ManualReviewService

    count = ManualReviewService(db).expire_manual_reviews()
    if count:
        logger.info("scheduler: expired %d manual reviews", count)


def _expire_manual_reviews_job() -> None:
    _run_with_metrics("expire_manual_reviews", _expire_manual_reviews_impl)


def start_scheduler() -> BackgroundScheduler | None:
    """Start the background scheduler if either job is enabled.

    Returns the scheduler (for lifespan to shut it down) or None if both jobs
    are disabled.
    """
    global _current_scheduler

    expire_interval = settings.SCHEDULER_EXPIRE_INTERVAL_SECONDS
    cleanup_interval = settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS
    manual_review_interval = settings.SCHEDULER_MANUAL_REVIEW_EXPIRE_INTERVAL_SECONDS

    if (not expire_interval or expire_interval <= 0) and (
        not cleanup_interval or cleanup_interval <= 0
    ) and (
        not manual_review_interval or manual_review_interval <= 0
    ):
        logger.info("scheduler: disabled (all intervals <=0)")
        _current_scheduler = None
        return None

    scheduler = BackgroundScheduler(daemon=True)
    jobs = 0
    if expire_interval and expire_interval > 0:
        scheduler.add_job(
            _expire_requests_job,
            trigger=IntervalTrigger(seconds=expire_interval),
            id="expire_requests",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            # Allow a missed tick up to 5 minutes to still fire (catches a
            # brief stall). Older missed runs are dropped, not piled up.
            misfire_grace_time=300,
        )
        jobs += 1
    if manual_review_interval and manual_review_interval > 0:
        scheduler.add_job(
            _expire_manual_reviews_job,
            trigger=IntervalTrigger(seconds=manual_review_interval),
            id="expire_manual_reviews",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            misfire_grace_time=300,
        )
        jobs += 1
    if cleanup_interval and cleanup_interval > 0:
        scheduler.add_job(
            _retention_cleanup_job,
            trigger=IntervalTrigger(seconds=cleanup_interval),
            id="retention_cleanup",
            replace_existing=True,
            max_instances=1,
            coalesce=True,
            misfire_grace_time=3600,
        )
        jobs += 1
    scheduler.start()
    _current_scheduler = scheduler
    logger.info("scheduler: started with %d job(s)", jobs)
    return scheduler


def stop_scheduler(scheduler: BackgroundScheduler | None) -> None:
    """Shut down the scheduler cleanly (called on app shutdown)."""
    global _current_scheduler
    if scheduler is not None:
        try:
            scheduler.shutdown(wait=False)
        except Exception:
            logger.exception("scheduler: error during shutdown")
    _current_scheduler = None


def scheduler_status() -> dict[str, Any]:
    """Report scheduler state for the /health readiness endpoint."""
    expire_interval = settings.SCHEDULER_EXPIRE_INTERVAL_SECONDS
    cleanup_interval = settings.SCHEDULER_CLEANUP_INTERVAL_SECONDS
    manual_review_interval = settings.SCHEDULER_MANUAL_REVIEW_EXPIRE_INTERVAL_SECONDS
    enabled = (expire_interval and expire_interval > 0) or (
        cleanup_interval and cleanup_interval > 0
    ) or (
        manual_review_interval and manual_review_interval > 0
    )
    if not enabled:
        return {
            "enabled": False,
            "expire_interval_seconds": expire_interval,
            "cleanup_interval_seconds": cleanup_interval,
            "manual_review_expire_interval_seconds": manual_review_interval,
        }
    running = _current_scheduler is not None and _current_scheduler.running
    return {
        "enabled": True,
        "running": bool(running),
        "expire_interval_seconds": expire_interval,
        "cleanup_interval_seconds": cleanup_interval,
        "manual_review_expire_interval_seconds": manual_review_interval,
        "jobs": [j.id for j in (_current_scheduler.get_jobs() if _current_scheduler else [])],
    }
