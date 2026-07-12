import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.requests import Request
from fastapi.responses import JSONResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware
from starlette.status import HTTP_400_BAD_REQUEST, HTTP_401_UNAUTHORIZED
from starlette.status import HTTP_403_FORBIDDEN, HTTP_404_NOT_FOUND
from starlette.status import HTTP_409_CONFLICT, HTTP_422_UNPROCESSABLE_ENTITY

from app.core.config import settings, validate_jwt_secret, validate_threadpool_size, validate_trusted_hosts
from app.core.logging_config import configure_logging
from app.core.metrics import mount_metrics
from app.core.notification_bus import bus as notification_bus
from app.database.session import check_database_connection
from app.middleware.request_logging import (
    RequestLoggingMiddleware,
    install_request_id_filter,
)
from app.routers import (
    admin,
    analytics,
    auth,
    dashboard,
    maintenance,
    medication_requests,
    meta,
    my_requests,
    notifications,
    pharmacy_responses,
    profile,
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

    STARTUP:
      * configure structured logging (Phase 12 O5)
      * fail fast on an insecure JWT signing key (Phase 10 O1)
      * initialise Sentry error monitoring (ENG-004)
      * validate DB connectivity at boot (Phase 12 O3)
      * start the background scheduler
      * capture the running asyncio loop so the notification bus can
        publish events from sync HTTP handlers
    SHUTDOWN:
      * stop the scheduler cleanly so no job fires mid-shutdown
      * release the loop reference so late publishers don't enqueue onto
        a closed loop
    """
    configure_logging()
    install_request_id_filter()
    logger.info("application starting up")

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

    scheduler = start_scheduler()
    logger.info(
        "application started",
        extra={"scheduler_started": scheduler is not None},
    )
    try:
        yield
    finally:
        if scheduler is not None:
            stop_scheduler(scheduler)
        # Drop the loop reference so any in-flight publish (from a
        # late-arriving request thread during shutdown) becomes a no-op
        # instead of crashing on `loop.is_closed()`.
        notification_bus.set_event_loop(None)  # type: ignore[arg-type]
        logger.info("application shut down")


app = FastAPI(title="Pharmy API", lifespan=lifespan)

# --- Phase 12 O5: request logging + request-id + metrics middleware ---
app.add_middleware(RequestLoggingMiddleware)

# --- Phase 10 O5 / F7.1: CORS (validated origins only) ---
from app.core.config import validate_cors_origins as _validate_cors_origins

_allowed_origins = _validate_cors_origins()
app.add_middleware(
    CORSMiddleware,
    allow_origins=_allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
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
app.include_router(admin.router)
app.include_router(dashboard.router)
app.include_router(analytics.router)
app.include_router(notifications.router)
app.include_router(maintenance.router)
app.include_router(meta.router)
app.include_router(profile.router)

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
