import logging

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

from app.core.config import settings

logger = logging.getLogger(__name__)


def _build_engine():
    """Build the SQLAlchemy engine with production-safe pool settings.

    Phase 12 (O3) — resilience:
      * pool_pre_ping=True  : every checked-out connection is validated with a
        cheap ping; a stale/closed connection is replaced transparently instead
        of surfacing as an OperationalError. This recovers from a Postgres
        restart or an idle-timeout drop WITHOUT a worker restart.
      * pool_recycle=1800   : recycle connections older than 30 minutes so we
        never hand out a connection that a firewall/load-balancer has silently
        reaped between the server's keepalive and our pool's check.
      * pool_size / max_overflow : explicit sizing (5 + 10). Tuned for a
        single-worker MVP; override via env if needed.

    SQLite (used by the test suite) uses SingletonThreadPool, which does not
    accept pool_size/max_overflow/pool_timeout — so we only pass those for
    queue-based pool dialects (i.e. Postgres in production).
    """
    kwargs = {
        "pool_pre_ping": True,
        "pool_recycle": settings.DATABASE_POOL_RECYCLE_SECONDS,
    }
    if not settings.DATABASE_URL.startswith("sqlite"):
        kwargs["pool_size"] = settings.DATABASE_POOL_SIZE
        kwargs["max_overflow"] = settings.DATABASE_MAX_OVERFLOW
        kwargs["pool_timeout"] = 30  # seconds to wait for a free connection
    return create_engine(settings.DATABASE_URL, **kwargs)


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def check_database_connection() -> bool:
    """Return True iff the database answers `SELECT 1` right now.

    Used by the /health/ready readiness probe (Phase 12 O4) and by the
    startup validation. Never raises — callers (health endpoint) must be able
    to convert a failure into a non-200 response, not a 500.
    """
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:  # noqa: BLE001 — health probes must not raise
        logger.error("database health check failed: %s", exc)
        return False
