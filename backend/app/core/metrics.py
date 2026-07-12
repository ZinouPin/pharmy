"""Prometheus metrics (Phase 12 O6).

Instruments:
  * http_requests_total{method, path_template, status}
  * http_request_duration_seconds{method, path_template, status}
  * http_request_errors_total{method, path_template}
  * scheduler_runs_total{job}
  * scheduler_failures_total{job}
  * scheduler_last_run_seconds{job}

Exposed at GET /metrics (Prometheus text exposition format). This module is
imported for its side effects (metric objects) and for make_metrics_app().
"""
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


def latest_metrics() -> tuple[bytes, str]:
    """Return the (body, content_type) for a /metrics scrape."""
    return generate_latest(REGISTRY), CONTENT_TYPE_LATEST


def mount_metrics(app: FastAPI) -> None:
    """Mount the Prometheus ASGI app under /metrics."""
    app.mount("/metrics", make_asgi_app(registry=REGISTRY))
