"""Structured logging configuration (Phase 12 O5 + Phase F9 Part 2).

Emits one JSON object per log line so logs are machine-parseable by any log
aggregator (Loki, CloudWatch, Datadog, ELK). Falls back to a colorised
"pretty" format when ``LOG_FORMAT=text`` (useful for local dev). A
``request_id`` field is added to the log record by
RequestLoggingMiddleware so every log line for a request shares one
correlation id.

Phase F9 Part 2 expanded the schema to include:

* ``request_id`` — propagated from the X-Request-ID header (or minted)
* ``trace_id`` / ``span_id`` — from the active OpenTelemetry span
  (only populated when OTel is enabled; otherwise empty)
* ``user_id`` — set by the auth dependency once the caller is known
* ``method``, ``path``, ``status_code``, ``duration_ms`` — request
  metadata (the access log line is the canonical one, but any
  module that logs during a request inherits them via contextvars)
* ``client_ip_hash`` — salted SHA-256 of the client IP; the raw IP
  is NEVER written to the log
"""
import json
import logging
import sys
from datetime import datetime, timezone

from app.core.config import settings
from app.core.telemetry import current_span_id, current_trace_id, current_user_id


class JsonFormatter(logging.Formatter):
    """One-line JSON per record. Extra fields under ``extra`` are merged.

    Reserved LogRecord attributes are skipped (they are bookkeeping
    noise). The correlation fields — ``request_id``, ``trace_id``,
    ``span_id``, ``user_id`` — are pulled from the corresponding
    contextvars so every log line during a request carries them
    automatically (no need for the caller to attach them).
    """

    _RESERVED = {
        "name", "msg", "args", "levelname", "levelno", "pathname", "filename",
        "module", "exc_info", "exc_text", "stack_info", "lineno", "funcName",
        "created", "msecs", "relativeCreated", "thread", "threadName",
        "processName", "process", "message", "asctime", "taskName",
    }

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "ts": datetime.fromtimestamp(record.created, tz=timezone.utc)
            .isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        # Correlation id injected by RequestLoggingMiddleware.
        rid = getattr(record, "request_id", None) or None
        if rid:
            payload["request_id"] = rid
        # OpenTelemetry context (Phase F9 Part 1) — only populated
        # when the active span is valid. The formatter is safe to
        # call from any thread / coroutine; the contextvars are
        # thread/task-local.
        for key, getter in (
            ("trace_id", current_trace_id),
            ("span_id", current_span_id),
            ("user_id", current_user_id),
        ):
            value = getter()
            if value:
                payload[key] = value
        # Merge any explicit ``extra={...}`` the caller attached.
        for key, value in record.__dict__.items():
            if key not in self._RESERVED and not key.startswith("_") and key not in payload:
                payload[key] = value
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str, separators=(",", ":"))


def configure_logging() -> None:
    """Configure root logging exactly once based on settings."""
    level = getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO)
    root = logging.getLogger()
    # Reset handlers so repeated calls (e.g. in tests) don't duplicate lines.
    root.handlers = []
    handler = logging.StreamHandler(sys.stdout)
    if settings.LOG_FORMAT.lower() == "json":
        handler.setFormatter(JsonFormatter())
    else:
        handler.setFormatter(
            logging.Formatter(
                "%(asctime)s %(levelname)-7s [%(name)s] %(message)s"
            )
        )
    root.addHandler(handler)
    root.setLevel(level)
    # Quiet noisy libraries that would flood production logs.
    for noisy in ("uvicorn.access", "sqlalchemy.engine", "apscheduler"):
        logging.getLogger(noisy).setLevel(logging.WARNING)
