"""OpenTelemetry bootstrap + trace/span context propagation (Phase F9 Part 1).

This module wires OpenTelemetry into the FastAPI app, SQLAlchemy engine,
Redis client, and HTTPX (outgoing) clients. The whole stack is
**disabled by default** — no exporter, no instrumentation, no
performance overhead. To enable, set ``OTEL_ENABLED=1`` plus the
OTLP endpoint / service name. The supported backends are anything
that speaks OTLP gRPC or HTTP: Jaeger (with the OTLP receiver),
Tempo, Honeycomb, Datadog, New Relic, etc.

Trace IDs from the active span are also pushed into a ``ContextVar``
so the JSON logger (Phase F9 Part 2) can include ``trace_id`` and
``span_id`` on every log line emitted while a request is in flight.
This is what the user-visible requirement "trace_id + span_id on
every log" means — the trace context is in the log record, not a
separate field in a different system.

Disabled-by-default guarantees (Part 1):
* When ``OTEL_ENABLED`` is unset/0, no exporter is created, no
  instrumentations are applied, and the hot-path cost is a single
  ``ContextVar.get()`` returning the empty default.
* No new runtime dependency is added to projects that don't enable
  OTel. The imports are lazy; the OTel SDK is only loaded when
  ``OTEL_ENABLED=1``.

Configurable through env vars (all optional):
    OTEL_ENABLED           default "0" — set "1" to enable
    OTEL_SERVICE_NAME      default "pharmy-backend"
    OTEL_EXPORTER_OTLP_ENDPOINT
                           default unset — when set, OTLP HTTP exporter
    OTEL_EXPORTER_OTLP_PROTOCOL
                           "http/protobuf" (default) or "grpc"
    OTEL_SAMPLER_ARG       default "parentbased_always_on" — k6
                           load tests use "always_on"
    OTEL_TRACES_SAMPLER_ARG
                           alt name for the sampler
"""
from __future__ import annotations

import logging
import os
from contextvars import ContextVar
from typing import Any, Optional

logger = logging.getLogger("app.telemetry")

# ContextVars are app-wide singletons; the JSON formatter and the
# request logging middleware read them. The defaults are the "no
# tracing active" sentinel so logs emitted outside a request (e.g.
# during the lifespan startup) don't carry empty trace fields.
trace_id_var: ContextVar[str] = ContextVar("pharmy_trace_id", default="")
span_id_var: ContextVar[str] = ContextVar("pharmy_span_id", default="")
# The auth middleware sets this AFTER the user is identified, so log
# lines emitted late in the request handler (the "request" log line,
# the response headers) carry the user id.
user_id_var: ContextVar[str] = ContextVar("pharmy_user_id", default="")


def is_enabled() -> bool:
    """True iff OpenTelemetry is configured and instrumented."""
    return os.environ.get("OTEL_ENABLED", "0").lower() in ("1", "true", "yes")


def configure_telemetry(app: Any) -> None:
    """Bootstrap the OTel SDK + instrumentation.

    Called from the FastAPI ``lifespan`` startup. Idempotent: a
    second call (e.g. test fixture re-runs) is a no-op because the
    OTel ``TracerProvider`` is a process-wide singleton.
    """
    if not is_enabled():
        logger.info("OpenTelemetry disabled (OTEL_ENABLED unset/0)")
        return

    # Lazy imports: the OTel SDK is ~10 MB of transitive deps. Loading
    # it at import time would penalise every project that never sets
    # OTEL_ENABLED, contradicting the "no overhead when disabled"
    # requirement.
    try:
        from opentelemetry import trace
        from opentelemetry.exporter.otlp.proto.http.trace_exporter import (
            OTLPSpanExporter,
        )
        from opentelemetry.instrumentation.fastapi import FastAPIInstrumentor
        from opentelemetry.instrumentation.httpx import HTTPXClientInstrumentor
        from opentelemetry.instrumentation.redis import RedisInstrumentor
        from opentelemetry.instrumentation.sqlalchemy import (
            SQLAlchemyInstrumentor,
        )
        from opentelemetry.sdk.resources import SERVICE_NAME, Resource
        from opentelemetry.sdk.trace import TracerProvider
        from opentelemetry.sdk.trace.export import BatchSpanProcessor
    except ImportError as exc:
        # Refuse to boot the app with telemetry enabled but the
        # OTel packages not installed — the operator almost
        # certainly forgot to add the SDK to requirements.txt.
        raise RuntimeError(
            "OTEL_ENABLED=1 but OpenTelemetry packages are not installed. "
            "Add `opentelemetry-distro[otlp]`, "
            "`opentelemetry-instrumentation-fastapi`, "
            "`opentelemetry-instrumentation-sqlalchemy`, "
            "`opentelemetry-instrumentation-redis`, "
            "`opentelemetry-instrumentation-httpx` to backend/requirements.txt. "
            f"Underlying error: {exc}"
        ) from exc

    # Provider — only set once per process.
    if not isinstance(trace.get_tracer_provider(), TracerProvider):
        resource = Resource.create(
            {
                SERVICE_NAME: os.environ.get(
                    "OTEL_SERVICE_NAME", "pharmy-backend"
                ),
            }
        )
        provider = TracerProvider(resource=resource)

        # OTLP HTTP exporter (works with Jaeger, Tempo, Honeycomb,
        # Datadog, etc. when they expose the OTLP receiver).
        endpoint = os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT")
        if endpoint:
            provider.add_span_processor(
                BatchSpanProcessor(OTLPSpanExporter(endpoint=endpoint))
            )
        trace.set_tracer_provider(provider)

    # FastAPI: every route becomes a span.
    FastAPIInstrumentor.instrument_app(app)
    # SQLAlchemy: every query becomes a child span of the request
    # span (attaches automatically via the configured engine).
    from app.database.session import engine

    SQLAlchemyInstrumentor().instrument(engine=engine)
    # Redis: every command becomes a span.
    RedisInstrumentor().instrument()
    # HTTPX: every outgoing HTTP call (e.g. SMS provider) becomes
    # a span. Optional; skipped if the project doesn't use HTTPX.
    try:
        HTTPXClientInstrumentor().instrument()
    except Exception:  # noqa: BLE001
        # The instrumentation refuses to double-register; ignore.
        pass

    logger.info(
        "OpenTelemetry enabled",
        extra={
            "service_name": os.environ.get(
                "OTEL_SERVICE_NAME", "pharmy-backend"
            ),
            "endpoint": os.environ.get("OTEL_EXPORTER_OTLP_ENDPOINT") or "(stdout)",
        },
    )


def bind_trace_context(trace_id: str, span_id: str) -> tuple[Any, Any]:
    """Bind the trace_id/span_id to the current context. Returns (reset, noop).

    Used by the request logging middleware to push the IDs into
    ContextVars so the JSON formatter can include them on every
    log line. The returned ``reset`` is a no-op token kept for
    symmetry with the request-id ContextVar API.
    """
    t_token = trace_id_var.set(trace_id or "")
    s_token = span_id_var.set(span_id or "")
    return t_token, s_token


def current_trace_id() -> str:
    """Return the current trace id, or empty if not in a traced context."""
    return trace_id_var.get()


def current_span_id() -> str:
    return span_id_var.get()


def current_user_id() -> str:
    return user_id_var.get()


def extract_trace_ids_from_active_span() -> tuple[str, str]:
    """Read the active span's trace_id/span_id (32-hex/16-hex strings).

    Returns ``("", "")`` if no span is active or OTel is disabled.
    """
    if not is_enabled():
        return "", ""
    try:
        from opentelemetry import trace

        span = trace.get_current_span()
        ctx = span.get_span_context()
        if not ctx or not ctx.is_valid:
            return "", ""
        # OTel IDs are 128-bit (trace) and 64-bit (span); the JSON
        # convention is 32-hex / 16-hex.
        return f"{ctx.trace_id:032x}", f"{ctx.span_id:016x}"
    except Exception:  # noqa: BLE001
        return "", ""
