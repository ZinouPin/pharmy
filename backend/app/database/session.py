"""Database connection / session / metrics helpers.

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

Phase F9.1 Part 4 — observability:
  * ``instrument_engine`` registers SQLAlchemy ``before_cursor_execute`` /
    ``after_cursor_execute`` / ``handle_error`` listeners on the engine.
    Each emits one ``database_query_duration_seconds`` observation and
    increments ``database_query_errors_total`` on a failed query.
  * The listeners are attached ONCE per process (idempotent — re-entries
    are no-ops).  SQLite in the test suite works the same way; the
    metrics are simply recorded into the same registry and surfaced
    when ``/metrics`` is scraped.
  * Listeners are NOT attached when ``METRICS_ENABLED=false`` to honour
    the "no runtime overhead when disabled" requirement (Phase F9.1
    Part 1 / Part 4).
"""
import logging

from sqlalchemy import create_engine, event, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import sessionmaker

from app.core.config import settings

logger = logging.getLogger(__name__)


def _set_sqlite_pragma(dbapi_connection, connection_record):  # noqa: ANN001
    """Enable FK enforcement on every new SQLite connection.

    SQLite requires ``PRAGMA foreign_keys = ON`` on EACH connection to enforce
    FK constraints (including CASCADE / SET NULL rules from the model
    definitions). Without this, deleting a patient whose ``medication_requests``
    rows reference them via ``ON DELETE CASCADE`` would silently leave the
    request rows orphaned. Postgres enforces FKs natively, so this is a
    SQLite-only concern.
    """
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("PRAGMA foreign_keys=ON")
    finally:
        cursor.close()


def _build_engine():
    """Build the SQLAlchemy engine with production-safe pool settings."""
    kwargs = {
        "pool_pre_ping": True,
        "pool_recycle": settings.DATABASE_POOL_RECYCLE_SECONDS,
    }
    if not settings.DATABASE_URL.startswith("sqlite"):
        kwargs["pool_size"] = settings.DATABASE_POOL_SIZE
        kwargs["max_overflow"] = settings.DATABASE_MAX_OVERFLOW
        kwargs["pool_timeout"] = 30  # seconds to wait for a free connection
    return create_engine(settings.DATABASE_URL, **kwargs)


# Wire the SQLite PRAGMA hook once at import time. Listening on the Engine
# class (not the instance) means every SQLite connection — including the
# test-suite's in-memory ``:memory:`` DBs — gets FK enforcement automatically.
if settings.DATABASE_URL.startswith("sqlite"):
    from sqlalchemy import event as _sa_event  # noqa: E402

    _sa_event.listen(Engine, "connect", _set_sqlite_pragma)


engine = _build_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

# ---------------------------------------------------------------------------
# Phase F9.1 Part 4: SQLAlchemy event listeners for Prometheus metrics.
# ---------------------------------------------------------------------------
# These listeners are attached exactly once per process.  Subsequent
# re-invocation is a no-op (the module-level ``_instrumentation_attached``
# guard is checked before attaching).
#
# Why we listen to ``before_cursor_execute`` and ``after_cursor_execute``:
#   * ``before_cursor_execute`` gives us the statement + parameters.
#     The statement is parsed to extract the table name for the label.
#   * ``after_cursor_execute`` fires after a successful round-trip and
#     carries no error.  We ``observe()`` the latency histogram here.
#   * ``handle_error`` fires when the cursor raised.  We bump the error
#     counter and re-raise (the application must see the failure).
_instrumentation_attached: bool = False


def _table_from_statement(statement: str) -> str:
    """Best-effort extraction of the table name from a SQL statement.

    Returns ``"unknown"`` when the statement is not a single-table DML
    (e.g. ``SELECT 1``, ``CREATE TABLE``, multi-statement transactions).
    The label cardinality is bounded — we do NOT include user ids, and
    we collapse unknown statements to a single bucket.
    """
    if not statement:
        return "unknown"
    head = statement.lstrip().split(None, 1)[0].upper() if statement else ""
    if head not in {"SELECT", "INSERT", "UPDATE", "DELETE"}:
        return "unknown"
    # Cheap parsing — first quoted identifier or first bare word after
    # the verb.  This is good enough for the metric label.
    tokens = statement.replace("\"", " ").replace("`", " ").split()
    try:
        verb_idx = 0
        for i, tok in enumerate(tokens):
            if tok.upper() == head:
                verb_idx = i
                break
        # ``INSERT INTO <table>``, ``UPDATE <table>``, ``DELETE FROM <table>``.
        candidate = tokens[verb_idx + 1]
        if candidate.upper() in {"INTO", "FROM"}:
            candidate = tokens[verb_idx + 2]
        # Strip schema qualifier ("public.foo" -> "foo").
        if "." in candidate:
            candidate = candidate.rsplit(".", 1)[-1]
        return candidate.strip(";").lower() or "unknown"
    except (IndexError, ValueError):
        return "unknown"


def _operation_from_statement(statement: str) -> str:
    """Return the SQL verb (``select`` / ``insert`` / ...) for the label."""
    head = statement.lstrip().split(None, 1)[0].lower() if statement else ""
    return head if head in {"select", "insert", "update", "delete"} else "other"


def instrument_engine() -> None:
    """Attach SQLAlchemy event listeners to the engine.

    Idempotent: subsequent calls are a no-op.  The function is
    auto-invoked at module import time (after ``engine`` is built)
    so the first query in the process is already instrumented.
    """
    global _instrumentation_attached
    if _instrumentation_attached:
        return
    from app.core.config import settings as _s

    if not getattr(_s, "METRICS_ENABLED", False):
        _instrumentation_attached = True  # mark so we don't re-check
        return

    from app.core.metrics import (
        database_query_duration_seconds,
        database_query_errors_total,
    )

    @event.listens_for(engine, "before_cursor_execute")
    def _before(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
        # Stash the start time on the connection so the after-hook can
        # compute the elapsed time without needing a parallel dict.
        context._pharmy_query_start = _now()

    @event.listens_for(engine, "after_cursor_execute")
    def _after(conn, cursor, statement, parameters, context, executemany):  # noqa: ANN001
        start = getattr(context, "_pharmy_query_start", None)
        if start is None:
            return
        elapsed = _now() - start
        try:
            database_query_duration_seconds.labels(
                operation=_operation_from_statement(statement),
                table=_table_from_statement(statement),
            ).observe(elapsed)
        except Exception:  # noqa: BLE001 — never break a query
            logger.debug("database_query_duration_seconds observe failed", exc_info=True)

    @event.listens_for(engine, "handle_error")
    def _handle_error(exception_context):  # noqa: ANN001
        try:
            statement = getattr(exception_context, "statement", "") or ""
            database_query_errors_total.labels(
                operation=_operation_from_statement(statement),
                table=_table_from_statement(statement),
            ).inc()
        except Exception:  # noqa: BLE001
            logger.debug("database_query_errors_total increment failed", exc_info=True)

    _instrumentation_attached = True


def _now() -> float:
    """Local helper for monotonic-ish time (no extra import at module top)."""
    import time as _t

    return _t.perf_counter()


# Attach listeners once at import time.  Skipping this would still leave
# the engine usable (the listeners are purely additive) but the first
# query would be unobserved.  Instrumenting at import is the documented
# contract — callers do not need to remember to opt in.
instrument_engine()


def get_db():
    db = SessionLocal()
    try:
        yield db
    except Exception:
        # Roll back any in-flight transaction before returning the
        # connection to the pool. SQLAlchemy's close() will roll back
        # an uncommitted transaction on its own, but doing it explicitly
        # keeps session state clean and avoids surfacing stale
        # savepoints/advisory-locks on a recycled connection.
        db.rollback()
        raise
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
