"""Structured logging configuration (Phase 12 O5).

Emits one JSON object per log line so logs are machine-parseable by any log
aggregator (Loki, CloudWatch, Datadog, ELK). Falls back to plain text when
LOG_FORMAT=text (useful for local dev). A ``request_id`` field is added to the
log record by RequestLoggingMiddleware so every log line for a request shares
one correlation id.
"""
import json
import logging
import sys
from datetime import datetime, timezone

from app.core.config import settings


class JsonFormatter(logging.Formatter):
    """One-line JSON per record. Extra fields under ``extra`` are merged."""

    _RESERVED = {
        "name", "msg", "args", "levelname", "levelno", "pathname", "filename",
        "module", "exc_info", "exc_text", "stack_info", "lineno", "funcName",
        "created", "msecs", "relativeCreated", "thread", "threadName",
        "processName", "process", "message", "asctime", "taskName",
    }

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": datetime.fromtimestamp(record.created, tz=timezone.utc)
            .isoformat(),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        # Correlation id injected by RequestLoggingMiddleware / contextvars.
        rid = getattr(record, "request_id", None)
        if rid:
            payload["request_id"] = rid
        # Merge any extra attributes the caller attached.
        for key, value in record.__dict__.items():
            if key not in self._RESERVED and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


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
