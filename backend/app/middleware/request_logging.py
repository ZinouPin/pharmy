"""Request logging + request-id + metrics middleware (Phase 12 O5/O6 + F9 Part 2/3).

For every request:
  * generates (or honours) a request id, echoed back as X-Request-ID;
  * pushes the request id, OpenTelemetry trace id + span id, and (after
    auth) the user id into per-request ContextVars so every log line
    emitted during the request carries them automatically;
  * logs method, path, status, latency, hashed client_ip, request_id at
    INFO (the canonical access log line);
  * records Prometheus http_requests_total / duration / errors counters;
  * on an unhandled exception, increments the error counter and re-raises
    (the global exception handler in main.py renders the 500 response).

A contextvar holds the current request id so any log line emitted during the
request (in any module) carries the same correlation id.
"""
import logging
import time
import uuid
from contextvars import ContextVar

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.core.netutil import get_client_ip, hash_client_ip

from app.core.metrics import (
    http_request_duration_seconds,
    http_request_errors_total,
    http_requests_total,
)
from app.core.telemetry import (
    bind_trace_context,
    extract_trace_ids_from_active_span,
)

logger = logging.getLogger("app.request")

# Correlation id available app-wide during a request. The default of
# "-" (rather than "") is intentional: every log line therefore
# carries a non-empty correlation field, which is a small win for
# log aggregator queries that key on `request_id IS NOT NULL`.
request_id_var: ContextVar[str] = ContextVar("request_id", default="-")


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # --- Phase F9 Part 3: honour incoming X-Request-ID -------------
        # nginx sets this header on every proxied request. The middleware
        # accepts it verbatim (it is a stable identifier the operator
        # can correlate with their LB/access logs). If absent, we mint
        # one. Either way, the value is echoed back on the response.
        incoming = request.headers.get("x-request-id")
        rid = incoming or uuid.uuid4().hex
        token = request_id_var.set(rid)

        # The path template (e.g. /requests/{id}) is richer than the raw path
        # for cardinality; fall back to the URL path. We resolve it after the
        # response so route matching has run.
        method = request.method
        path = request.url.path

        # --- Phase F9 Part 1: extract trace_id/span_id from active span -
        # Empty when OTel is disabled; the JSON formatter silently omits
        # empty fields so the JSON shape is consistent.
        trace_id, span_id = extract_trace_ids_from_active_span()
        bind_trace_context(trace_id, span_id)

        start = time.perf_counter()
        status_code = 500
        client_ip = get_client_ip(request)
        client_ip_hash = hash_client_ip(client_ip)
        try:
            response: Response = await call_next(request)
            status_code = response.status_code
            # Phase F9 Part 3: echo the request id on every response so the
            # browser / curl / k6 can correlate client-side errors with the
            # server log entry. Also useful for support: "send me your
            # X-Request-ID" maps to a single log line.
            response.headers["X-Request-ID"] = rid
            return response
        except Exception:
            status_code = 500
            http_request_errors_total.labels(method=method, path_template=path).inc()
            logger.exception(
                "unhandled exception",
                extra={
                    "request_id": rid,
                    "method": method,
                    "path": path,
                    "client_ip_hash": client_ip_hash,
                    "trace_id": trace_id,
                    "span_id": span_id,
                },
            )
            raise
        finally:
            elapsed = time.perf_counter() - start
            # Prom metrics. Use the matched route template when available for
            # stable cardinality (avoids per-id blow-up).
            template = path
            route = request.scope.get("route")
            if route is not None and getattr(route, "path", None):
                template = route.path
            try:
                http_requests_total.labels(
                    method=method,
                    path_template=template,
                    status=str(status_code),
                ).inc()
                http_request_duration_seconds.labels(
                    method=method,
                    path_template=template,
                    status=str(status_code),
                ).observe(elapsed)
            except Exception:  # noqa: BLE001 — metrics must never break a request
                pass
            # Phase F9 Part 2: every required field on the access log line.
            # The JSON formatter picks up ``request_id`` from the
            # ``_RequestIdFilter``; the rest go via the explicit extra
            # so the formatter does not need to know about the request
            # shape. ``client_ip_hash`` is the salted hash from
            # ``netutil.hash_client_ip`` — the raw IP is NEVER logged.
            logger.info(
                "request",
                extra={
                    "request_id": rid,
                    "method": method,
                    "path": path,
                    "status_code": status_code,
                    "duration_ms": round(elapsed * 1000, 2),
                    "client_ip_hash": client_ip_hash,
                    "trace_id": trace_id,
                    "span_id": span_id,
                },
            )
            request_id_var.reset(token)


class _RequestIdFilter(logging.Filter):
    """Attach the current request_id to every record that lacks one."""

    def filter(self, record: logging.LogRecord) -> bool:
        if not getattr(record, "request_id", None):
            record.request_id = request_id_var.get()
        return True


def install_request_id_filter() -> None:
    """Add the request-id filter to the root logger."""
    logging.getLogger().addFilter(_RequestIdFilter())


# --- Phase F9 Part 3: helpers for the auth dependency ----------------------
# The auth dependency (see app/api/deps.py) calls ``bind_user_id`` once
# the caller is identified. The id is then visible in every log line
# emitted after that point. The ContextVar is task-local so concurrent
# requests on different workers / threads each see their own id.
def bind_user_id(user_id: str) -> object:
    """Bind the authenticated user id for the rest of the request.

    Returns an opaque token; pass it to :func:`reset_user_id` in a
    ``finally`` block.
    """
    from app.core.telemetry import user_id_var

    return user_id_var.set(user_id or "")


def reset_user_id(token: object) -> None:
    """Reset the user_id ContextVar. Call from the auth dependency's finally."""
    from app.core.telemetry import user_id_var

    try:
        user_id_var.reset(token)  # type: ignore[arg-type]
    except (ValueError, LookupError):
        pass
