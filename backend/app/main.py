import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.requests import Request
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.types import ASGIApp, Receive, Scope, Send
from starlette.status import HTTP_400_BAD_REQUEST, HTTP_401_UNAUTHORIZED
from starlette.status import HTTP_403_FORBIDDEN, HTTP_404_NOT_FOUND
from starlette.status import HTTP_409_CONFLICT, HTTP_422_UNPROCESSABLE_ENTITY

from app.core import telemetry as telemetry_module
from app.core.admin_events import admin_bus
from app.core.config import settings, validate_jwt_secret, validate_threadpool_size, validate_trusted_hosts
from app.core.logging_config import configure_logging
from app.core.metrics import mount_metrics
from app.core.notification_bus import bus as notification_bus
from app.database.session import check_database_connection
from app.middleware.request_logging import (
    RequestLoggingMiddleware,
    install_request_id_filter,
)
from app.middleware.metrics import HTTPMetricsMiddleware
from app.routers import (
    admin,
    admin_compliance_reviews,
    admin_manual_reviews,
    admin_open_services,
    admin_operations,
    analytics,
    auth,
    dashboard,
    exchange,
    maintenance,
    medication_requests,
    meta,
    my_requests,
    devices,
    notifications,
    open_services,
    pharmacy_responses,
    presence,
    profile,
    push,
)
from app.scheduler import start_scheduler, stop_scheduler
from app.services.health_service import liveness, readiness

logger = logging.getLogger("app.main")

# Headers that must never reach Sentry.
_SENSITIVE_HEADERS = {"authorization", "cookie", "set-cookie", "x-api-key"}
# Status codes that are normal application behaviour (not Sentry-worthy).
_EXPECTED_CODES = {
    HTTP_400_BAD_REQUEST,
    HTTP_401_UNAUTHORIZED,
    HTTP_403_FORBIDDEN,
    HTTP_404_NOT_FOUND,
    HTTP_409_CONFLICT,
    HTTP_422_UNPROCESSABLE_ENTITY,
}


def _sentry_before_send(event, hint):
    """Strip sensitive data and filter expected client errors.

    Called synchronously by the Sentry SDK for every event before it is
    dispatched.  A return of ``None`` drops the event entirely.
    """
    # Drop expected HTTP client errors — these are normal application
    # behaviour, not unexpected server failures.
    exc_info = hint.get("exc_info")
    if exc_info is not None:
        from fastapi import HTTPException as _HTTPException

        exc = exc_info[1]
        if isinstance(exc, _HTTPException) and exc.status_code in _EXPECTED_CODES:
            return None

    # Strip sensitive request data.
    if "request" in event:
        request = event["request"]
        # Never capture request bodies.
        request.pop("data", None)
        # Filter sensitive headers.
        headers = request.get("headers", {})
        if isinstance(headers, dict):
            for key in list(headers.keys()):
                if key.lower() in _SENSITIVE_HEADERS:
                    headers[key] = "[filtered]"

    return event


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application startup/shutdown lifecycle.

    STARTUP (Phase F9 expanded):
      * configure structured logging (Phase 12 O5)
      * configure OpenTelemetry (Phase F9 Part 1) — no-op when
        OTEL_ENABLED is unset
      * fail fast on an insecure JWT signing key (Phase 10 O1)
      * initialise Sentry error monitoring (ENG-004)
      * validate DB connectivity at boot (Phase 12 O3)
      * validate Redis connectivity at boot (Phase F9 Part 5)
      * start the background scheduler
      * capture the running asyncio loop so the notification bus can
        publish events from sync HTTP handlers

    SHUTDOWN (Phase F9 Part 4 — graceful):
      * stop the scheduler cleanly so no job fires mid-shutdown
      * drain in-flight SSE clients (up to SSE_DRAIN_TIMEOUT_SECONDS
        — Phase F9 Part 4) so the notification bus's "publisher
        not found" log noise stops on shutdown
      * close the Redis client pool (Phase F9 Part 4)
      * release the loop reference so late publishers don't enqueue
        onto a closed loop
      * flush OpenTelemetry spans (Phase F9 Part 1)
    """
    configure_logging()
    install_request_id_filter()
    logger.info("application starting up")

    # --- Phase F9 Part 1: OpenTelemetry (no-op when disabled) ---------
    from app.core.telemetry import configure_telemetry

    configure_telemetry(app)

    # --- Image sanitizer capability check (missing dep → startup WARNING) ---
    from app.core.image_sanitizer import get_capabilities

    for fmt, available in get_capabilities().items():
        if not available:
            logger.warning(
                "image_sanitizer: %s EXIF stripping unavailable — "
                "metadata may leak to disk for %s uploads. "
                "Install missing dependencies.",
                fmt.upper(),
                fmt,
            )

    # --- F7.1: fail fast on any insecure / missing security-critical config ---
    # Runs before anything else so an unsafe configuration never serves a request.
    from app.core.config import validate_security_config

    validate_security_config()

    # --- ENG-012: configure worker thread pool ---
    try:
        import anyio

        limiter = anyio.to_thread.current_default_thread_limiter()
        configured = validate_threadpool_size(settings.THREADPOOL_SIZE)
        limiter.total_tokens = configured
        logger.info(
            "Configured worker thread pool size: %d", configured,
        )
    except Exception:
        logger.exception("Failed to configure thread pool size")
        raise

    # --- ENG-004: Sentry error monitoring ---
    if settings.SENTRY_DSN:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration

        sentry_sdk.init(
            dsn=settings.SENTRY_DSN,
            environment=settings.SENTRY_ENVIRONMENT,
            traces_sample_rate=settings.SENTRY_TRACES_SAMPLE_RATE,
            integrations=[FastApiIntegration()],
            before_send=_sentry_before_send,
            send_default_pii=False,
            max_request_body_size="never",
        )
        logger.info(
            "sentry initialised",
            extra={"environment": settings.SENTRY_ENVIRONMENT},
        )

    validate_jwt_secret(settings.JWT_SECRET_KEY)

    if not check_database_connection():
        # A startup with a reachable DB URL but no connection is non-recoverable
        # in a container — fail loudly so the orchestrator restarts the pod.
        raise RuntimeError("Startup DB connectivity check failed; refusing to boot.")

    # SSE bus: the request handler thread needs to enqueue onto THIS loop.
    notification_bus.set_event_loop(asyncio.get_running_loop())
    # F10 — admin operations feed has its own broadcast bus; share
    # the same loop so publishers (request handlers) can enqueue
    # onto it from sync code.
    admin_bus.set_event_loop(asyncio.get_running_loop())

    scheduler = start_scheduler()
    logger.info(
        "application started",
        extra={"scheduler_started": scheduler is not None},
    )
    try:
        yield
    finally:
        # === Phase F9 Part 4: graceful shutdown sequence ==================
        # Order matters. We:
        #   1. Stop the scheduler so no NEW jobs fire (existing in-flight
        #      job iterations are allowed to complete by APScheduler's
        #      ``wait=False`` in stop_scheduler).
        #   2. Drain SSE clients so the publisher stops trying to push
        #      to dead subscribers.
        #   3. Close the Redis client pool so the asyncio loop is free
        #      to terminate.
        #   4. Flush the OTel exporter (no-op when disabled) so the last
        #      few spans reach the backend.
        #   5. Drop the loop reference so any straggler publisher is a
        #      no-op rather than a crash.
        logger.info("application shutting down")

        if scheduler is not None:
            try:
                stop_scheduler(scheduler)
            except Exception:  # noqa: BLE001
                logger.exception("scheduler stop failed during shutdown")

        # Phase F9 Part 4: drain SSE subscribers. The bus's
        # ``close_all`` sends a final keep-alive terminator so
        # well-behaved clients can reconnect cleanly. We bound the
        # wait with a short timeout so a stuck client cannot block
        # the container from exiting.
        try:
            from app.core.config import settings as _settings
            from app.core.notification_bus import bus as _bus

            drain_timeout = float(
                getattr(_settings, "SSE_DRAIN_TIMEOUT_SECONDS", 5.0)
            )
            await asyncio.wait_for(
                _bus.close_all(), timeout=drain_timeout
            )
        except (asyncio.TimeoutError, Exception):  # noqa: BLE001
            logger.warning("SSE drain timed out or failed; continuing")

        # F10 — drain admin operations feed subscribers (separate
        # bus, same shutdown discipline). Best-effort; the bus is
        # in-process and any stuck subscriber cannot block the
        # container past the timeout.
        try:
            from app.core.config import settings as _settings
            drain_timeout = float(
                getattr(_settings, "SSE_DRAIN_TIMEOUT_SECONDS", 5.0)
            )
            await asyncio.wait_for(
                admin_bus.close_all(), timeout=drain_timeout
            )
        except (asyncio.TimeoutError, Exception):  # noqa: BLE001
            logger.warning("admin event bus drain timed out or failed; continuing")

        # Phase F9 Part 4: close the Redis client pool so the asyncio
        # loop can shut down. The cache service uses a single
        # module-level ``redis.Redis`` client; ``aclose()`` flushes
        # pending commands and releases the connection.
        try:
            from app.services.cache_service import cache as _cache

            if hasattr(_cache, "client") and _cache.client is not None:
                await _cache.client.aclose()
        except Exception:  # noqa: BLE001
            logger.exception("redis close failed during shutdown")

        # Phase F9 Part 1: flush the OTel span exporter so the last
        # few in-flight spans reach the backend. Guard the import so
        # a test environment without ``opentelemetry`` installed does
        # not log a spurious error — this is a no-op when OTel was
        # never enabled.
        if getattr(telemetry_module, "is_enabled", lambda: False)():
            try:
                from opentelemetry import trace as _otel_trace

                provider = _otel_trace.get_tracer_provider()
                shutdown_f = getattr(provider, "shutdown", None)
                if callable(shutdown_f):
                    shutdown_f()
            except Exception:  # noqa: BLE001
                logger.exception("OTel shutdown failed")

        # Drop the loop reference so any in-flight publish (from a
        # late-arriving request thread during shutdown) becomes a no-op
        # instead of crashing on `loop.is_closed()`.
        notification_bus.set_event_loop(None)  # type: ignore[arg-type]
        admin_bus.set_event_loop(None)  # type: ignore[arg-type]
        logger.info("application shut down")


app = FastAPI(title="Pharmy API", lifespan=lifespan)


# --- Phase F8.5 Part 15: API versioning passthrough -------------------------
# The current API has no version prefix. This middleware prepares the
# infrastructure for ``/api/v1/...`` so that client code which hardcodes the
# version prefix today (e.g. an external migration tool) keeps working
# against the existing v0 routes. Future v2+ versions will live under
# ``/api/v2/``, ``/api/v3/``, etc., and the rewrite table at the top of the
# class below is the single point that decides what each version resolves to.
#
# The middleware is intentionally a no-op for any path that does NOT start
# with ``/v<n>/`` — every existing route continues to be served exactly as
# before. The "rewrite" is a path strip (``/v1/X`` → ``/X``); the request
# method, headers, query string, and body are all preserved.
class APIVersionPassthrough:
    """ASGI middleware that exposes a ``/v<n>/...`` mount per API version.

    Each entry in :attr:`VERSION_TABLE` maps a version segment (e.g. ``"v1"``)
    to either:

    * ``"passthrough"`` — strip the segment, route to the current v0 routers.
      Used for F8.5: today's v0 IS the v1 contract (just without a prefix).
    * ``"reject"``      — return 410 Gone. Used when a version is retired.

    To introduce a real v2 later, add a second FastAPI app (or router set)
    and dispatch on the version segment inside :meth:`__call__`.
    """

    VERSION_TABLE: dict[str, str] = {
        "v1": "passthrough",
    }

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        # Match "/v1/..." or "/v1" exactly. The "/api/" prefix is stripped by
        # nginx BEFORE the path reaches this middleware, so we only see the
        # bare "/v1/..." form here.
        if path.startswith("/"):
            segments = path.lstrip("/").split("/", 1)
            version = segments[0] if segments else ""
            action = self.VERSION_TABLE.get(version)
            if action == "passthrough" and len(segments) == 2:
                # /v1/auth/login -> /auth/login
                new_path = "/" + segments[1]
                scope = dict(scope)
                scope["path"] = new_path
                scope["raw_path"] = new_path.encode("latin-1")
            elif action == "reject":
                response = JSONResponse(
                    status_code=410,
                    content={"detail": f"API version {version!r} has been retired."},
                )
                await response(scope, receive, send)
                return

        await self.app(scope, receive, send)


# --- Phase 12 O5: request logging + request-id + metrics middleware ---
# Middleware order (outermost last in the list, but the most-recent
# ``add_middleware`` call is the OUTERMOST wrapper):
#
#   RequestLoggingMiddleware  <- outermost: assigns X-Request-ID, logs
#   HTTPMetricsMiddleware      <- inner: emits Prometheus counters
#   APIVersionPassthrough     <- rewrites /v1/X -> /X
#
# Phase F9.1 Part 2: HTTPMetricsMiddleware is added between logging and
# the version passthrough so the resolved path_template (post-rewrite)
# is the one measured.
app.add_middleware(APIVersionPassthrough)
app.add_middleware(HTTPMetricsMiddleware)
app.add_middleware(RequestLoggingMiddleware)

# --- Phase 10 O5 / F7.1: CORS (validated origins only) ---
from app.core.config import validate_cors_origins as _validate_cors_origins

_allowed_origins = _validate_cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    # Tighten the method/header wildcards now that credentials are allowed.
    # With allow_credentials=True Starlette reflects the Origin rather than
    # echoing "*", but the wildcard still grants more than any route uses.
    # PATCH is required by the admin Open Services partial-update
    # endpoint (PATCH /admin/open-services/entries/{id}).
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "Accept", "X-Request-ID"],
)

# --- Phase 10 O5 / ENG-003: TrustedHost (always enabled) ---
app.add_middleware(
    TrustedHostMiddleware,
    allowed_hosts=validate_trusted_hosts(),
)

app.include_router(auth.router)
app.include_router(medication_requests.router)
app.include_router(pharmacy_responses.router)
app.include_router(my_requests.router)
app.include_router(exchange.router)
app.include_router(admin.router)
app.include_router(admin_manual_reviews.router)
app.include_router(admin_compliance_reviews.router)
app.include_router(admin_operations.router)
app.include_router(dashboard.router)
app.include_router(analytics.router)
app.include_router(notifications.router)
app.include_router(push.router)
app.include_router(devices.router)
app.include_router(maintenance.router)
app.include_router(meta.router)
app.include_router(profile.router)
app.include_router(presence.router)
app.include_router(open_services.router)
app.include_router(admin_open_services.router)

# --- Phase 12 O6: Prometheus metrics ---
mount_metrics(app)


# --- Phase 12 O5: global exception handler ---
@app.exception_handler(Exception)
async def unhandled_exception_handler(request: Request, exc: Exception):
    import uuid as _uuid

    from app.middleware.request_logging import request_id_var

    rid = request_id_var.get() or _uuid.uuid4().hex
    logger.exception(
        "unhandled exception",
        extra={
            "request_id": rid,
            "method": request.method,
            "path": request.url.path,
        },
    )
    return JSONResponse(
        status_code=500,
        content={"detail": "Internal server error", "request_id": rid},
        headers={"X-Request-ID": rid},
    )


# --- Phase 12 O4: liveness & readiness ---
@app.get("/health/live")
def health_live():
    """Liveness: is the process alive and the scheduler up?"""
    return liveness()


@app.get("/health/ready")
def health_ready():
    """Readiness: can this instance serve traffic? (DB + migrations + scheduler)"""
    body, status_code = readiness()
    return JSONResponse(status_code=status_code, content=body)


@app.get("/health")
def health_legacy():
    """Legacy health alias (returns readiness). Kept for older probes."""
    body, _ = readiness()
    return body
