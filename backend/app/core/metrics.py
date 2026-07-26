"""Prometheus metrics (Phase 12 O6, Phase F9.1).

Instruments:
  HTTP (Part 2):
    * http_requests_total{method, path_template, status}
    * http_request_duration_seconds{method, path_template, status}
    * http_request_errors_total{method, path_template}

  Business (Part 3):
    * medication_requests_created_total{status}
    * pharmacy_responses_total{response_status}
    * notification_sent_total{provider, status}
    * sse_active_connections (gauge)
    * uploads_total{type, status}

  Database (Part 4):
    * database_query_duration_seconds{operation, table}
    * database_query_errors_total{operation, table}

  Redis (Part 5):
    * redis_operations_total{operation, status}

  Scheduler (legacy):
    * scheduler_runs_total{job}
    * scheduler_failures_total{job}
    * scheduler_last_run_seconds{job}

  Rate limits (legacy):
    * rate_limit_rejections_total{limiter, scope}
    * http_429_total{path_template}

Exposed at GET /metrics (Prometheus text exposition format) when
``METRICS_ENABLED=true``.  See :func:`mount_metrics` for the conditional
mount logic.

Lazy initialization: every counter / histogram / gauge is created at module
import time on the dedicated :data:`REGISTRY` (not the global default — a
fresh registry prevents duplicate-metric errors on app reload).  The
counters themselves are cheap (``int`` increments) so they do not add
noticeable overhead even when ``METRICS_ENABLED=false``; the ``/metrics``
endpoint is the only path that does work proportional to the registry
size, and it is short-circuited when ``METRICS_ENABLED=false``.
"""
from __future__ import annotations

from typing import Any

from fastapi import FastAPI
from prometheus_client import (
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    Counter,
    Gauge,
    Histogram,
    generate_latest,
    make_asgi_app,
)

# A dedicated registry so test app instances don't leak metric duplicates
# across reloads (the default global registry would error on re-import).
REGISTRY = CollectorRegistry()

# ============================================================================
# HTTP request metrics (Part 2)
# ============================================================================
http_requests_total = Counter(
    "http_requests_total",
    "Total HTTP requests handled.",
    ["method", "path_template", "status"],
    registry=REGISTRY,
)
http_request_duration_seconds = Histogram(
    "http_request_duration_seconds",
    "HTTP request latency in seconds.",
    ["method", "path_template", "status"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10),
    registry=REGISTRY,
)
http_request_errors_total = Counter(
    "http_request_errors_total",
    "Total HTTP requests that resulted in an unhandled exception (5xx).",
    ["method", "path_template"],
    registry=REGISTRY,
)

# ============================================================================
# Business metrics (Part 3)
# ============================================================================
medication_requests_created_total = Counter(
    "medication_requests_created_total",
    "Total medication requests created or transitioned.",
    ["status"],
    registry=REGISTRY,
)

pharmacy_responses_total = Counter(
    "pharmacy_responses_total",
    "Total pharmacy responses to medication requests.",
    ["response_status"],
    registry=REGISTRY,
)

notification_sent_total = Counter(
    "notification_sent_total",
    "Total notifications delivered by each provider.",
    ["provider", "status"],
    registry=REGISTRY,
)

sse_active_connections = Gauge(
    "sse_active_connections",
    "Number of currently-open Server-Sent Events connections.",
    registry=REGISTRY,
)

uploads_total = Counter(
    "uploads_total",
    "Total upload attempts (prescriptions, proof documents).",
    ["type", "status"],
    registry=REGISTRY,
)

# ============================================================================
# Database metrics (Part 4)
# ============================================================================
database_query_duration_seconds = Histogram(
    "database_query_duration_seconds",
    "SQLAlchemy query duration in seconds.",
    ["operation", "table"],
    buckets=(0.001, 0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5),
    registry=REGISTRY,
)
database_query_errors_total = Counter(
    "database_query_errors_total",
    "Total SQLAlchemy queries that raised an error.",
    ["operation", "table"],
    registry=REGISTRY,
)

# ============================================================================
# Redis metrics (Part 5)
# ============================================================================
redis_operations_total = Counter(
    "redis_operations_total",
    "Total Redis operations performed by the cache layer.",
    ["operation", "status"],
    registry=REGISTRY,
)

# ============================================================================
# Scheduler metrics (legacy — Phase 12)
# ============================================================================
scheduler_runs_total = Counter(
    "scheduler_runs_total",
    "Total scheduler job executions.",
    ["job"],
    registry=REGISTRY,
)
scheduler_failures_total = Counter(
    "scheduler_failures_total",
    "Total scheduler job executions that raised.",
    ["job"],
    registry=REGISTRY,
)
scheduler_last_run_seconds = Gauge(
    "scheduler_last_run_seconds",
    "Unix timestamp of the last scheduler run for a job.",
    ["job"],
    registry=REGISTRY,
)

# ============================================================================
# Rate limit metrics (legacy — Phase F8.5 Part 9)
# ============================================================================
# ============================================================================
# Image sanitization metrics (audit P1-3)
# ============================================================================
image_sanitizer_failures_total = Counter(
    "image_sanitizer_failures_total",
    "Total EXIF/metadata stripping failures by format. The original bytes "
    "(potentially containing GPS) are persisted when this counter increments.",
    ["format"],
    registry=REGISTRY,
)

# ============================================================================
# Admin photo-purge metrics (F11)
# ============================================================================
admin_photo_purge_total = Counter(
    "admin_photo_purge_total",
    "Total admin-initiated photo-purge operations.",
    ["action", "status"],
    registry=REGISTRY,
)

# ============================================================================
# Rate limit metrics (legacy — Phase F8.5 Part 9)
# ============================================================================
rate_limit_rejections_total = Counter(
    "rate_limit_rejections_total",
    "Total requests rejected with HTTP 429 by a rate limiter.",
    ["limiter", "scope"],
    registry=REGISTRY,
)
http_429_total = Counter(
    "http_429_total",
    "Total HTTP 429 responses (alias of http_requests_total{status=429} for "
    "Grafana panels that prefer a dedicated series).",
    ["path_template"],
    registry=REGISTRY,
)


# ============================================================================
# Public API
# ============================================================================
def latest_metrics() -> tuple[bytes, str]:
    """Return the (body, content_type) for a /metrics scrape."""
    return generate_latest(REGISTRY), CONTENT_TYPE_LATEST


def mount_metrics(app: FastAPI) -> None:
    """Mount the Prometheus ASGI app under /metrics.

    Phase F9.1 Part 1: gated on ``settings.METRICS_ENABLED``.  When
    disabled, the route is NOT mounted and any request to ``/metrics``
    returns 404 (it is not part of the public surface).  This is the
    "no runtime overhead" guarantee — the counter increments are cheap
    and still run, but the scrape endpoint does no work and the metrics
    payload is not generated.
    """
    from app.core.config import settings

    if not getattr(settings, "METRICS_ENABLED", False):
        return
    app.mount("/metrics", make_asgi_app(registry=REGISTRY))


def is_metrics_enabled() -> bool:
    """True iff the /metrics endpoint is exposed.

    Used by callers (tests, OTel shutdown) that want to avoid touching
    the metrics module at all when the feature is off.
    """
    from app.core.config import settings

    return bool(getattr(settings, "METRICS_ENABLED", False))
