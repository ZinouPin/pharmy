"""Request logging + request-id + metrics middleware (Phase 12 O5/O6).

For every request:
  * generates (or honours) a request id, echoed back as X-Request-ID;
  * logs method, path, status, latency, client_ip, request_id at INFO;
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

from app.core.netutil import get_client_ip

from app.core.metrics import (
    http_request_duration_seconds,
    http_request_errors_total,
    http_requests_total,
)

logger = logging.getLogger("app.request")

# Correlation id available app-wide during a request.
request_id_var: ContextVar[str] = ContextVar("request_id", default="-")


class RequestLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        # Honour an incoming X-Request-ID (set by the reverse proxy) or mint one.
        incoming = request.headers.get("x-request-id")
        rid = incoming or uuid.uuid4().hex
        token = request_id_var.set(rid)

        # The path template (e.g. /requests/{id}) is richer than the raw path
        # for cardinality; fall back to the URL path. We resolve it after the
        # response so route matching has run.
        method = request.method
        path = request.url.path

        start = time.perf_counter()
        status_code = 500
        try:
            response: Response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = rid
            return response
        except Exception:
            status_code = 500
            http_request_errors_total.labels(method=method, path_template=path).inc()
            logger.exception(
                "unhandled exception",
                extra={"request_id": rid, "method": method, "path": path},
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
            logger.info(
                "request",
                extra={
                    "request_id": rid,
                    "method": method,
                    "path": path,
                    "status": status_code,
                    "duration_ms": round(elapsed * 1000, 2),
                    "client_ip": get_client_ip(request),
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
