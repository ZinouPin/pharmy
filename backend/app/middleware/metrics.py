"""HTTP request metrics middleware (Phase F9.1 Part 2).

Tracks per-request:

* ``http_requests_total{method, path_template, status}`` — request counter
* ``http_request_duration_seconds{method, path_template, status}`` —
  latency histogram (P50 / P95 / P99 are queryable in PromQL via
  ``histogram_quantile``)
* ``http_request_errors_total{method, path_template}`` — 5xx error counter

The middleware is intentionally a separate ``BaseHTTPMiddleware`` from
:class:`app.middleware.request_logging.RequestLoggingMiddleware` so that:

* The two middlewares can be ordered independently (e.g. to skip
  metrics for ``/metrics`` itself to avoid recursion noise).
* The logging middleware can be removed (e.g. in a CLI tool) without
  losing metrics, and vice versa.
* The cardinality discipline is centralised here: the resolved
  ``path_template`` (e.g. ``/requests/{id}``) is used instead of the raw
  ``request.url.path`` so per-id explosions never happen.

Both middlewares are wired in :file:`app/main.py`.  The metrics middleware
must come AFTER :class:`APIVersionPassthrough` so the rewritten path
(``/v1/auth/login`` → ``/auth/login``) is the one measured.
"""
from __future__ import annotations

import logging
import time

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.core.metrics import (
    http_request_duration_seconds,
    http_request_errors_total,
    http_requests_total,
)

logger = logging.getLogger("app.metrics")


class HTTPMetricsMiddleware(BaseHTTPMiddleware):
    """Prometheus counters + histogram for every HTTP request.

    Cheap on the hot path: a single ``time.perf_counter()`` call at
    the top of the request, a single ``Histogram.observe`` at the end.
    The label set is bounded (``method`` is 8 known verbs, ``status``
    is < 10 distinct codes observed in production) so the series count
    stays linear in the route count, not in the request count.
    """

    async def dispatch(self, request: Request, call_next):
        method = request.method
        path = request.url.path
        start = time.perf_counter()
        status_code = 500
        try:
            response: Response = await call_next(request)
            status_code = response.status_code
            return response
        except Exception:
            status_code = 500
            # Use the raw path here — we don't know yet whether route
            # resolution will succeed, so we conservatively label by
            # the URL path.  The catch block in request_logging is the
            # source of truth for the 5xx counter.
            try:
                http_request_errors_total.labels(
                    method=method, path_template=path
                ).inc()
            except Exception:  # noqa: BLE001 — never break a request
                pass
            raise
        finally:
            elapsed = time.perf_counter() - start
            # Resolve to the matched route template (stable cardinality)
            # when available; fall back to the raw path so an un-matched
            # 404 still records something meaningful.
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
                logger.debug("metrics increment failed", exc_info=True)
