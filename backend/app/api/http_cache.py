import hashlib
import logging
from datetime import datetime, timezone
from email.utils import formatdate, parsedate_to_datetime
from typing import Any

from fastapi import Request, Response

logger = logging.getLogger(__name__)


def _latest_timestamp(items: list[Any]) -> datetime | None:
    latest: datetime | None = None
    for item in items:
        ts = getattr(item, "created_at", None) or getattr(item, "updated_at", None)
        if ts is not None:
            if latest is None or ts > latest:
                latest = ts
    return latest


def _read_status_fingerprint(items: list[Any]) -> str:
    """Compact fingerprint of every item's ``is_read`` flag.

    Needed because :func:`generate_etag` only hashes the latest timestamp
    and item count — marking a notification read changes neither, so the
    ETag stays identical and the browser serves a stale 304 with the old
    ``is_read`` values.
    """
    parts: list[str] = []
    for item in items:
        flag = getattr(item, "is_read", None)
        if flag is not None:
            parts.append("1" if flag else "0")
    return "".join(parts) if parts else ""


def generate_etag(items: list[Any]) -> str | None:
    """Produce a stable ETag from latest timestamp + item count + read-state."""
    latest = _latest_timestamp(items)
    read_fingerprint = _read_status_fingerprint(items)
    if latest is not None:
        raw = f"{latest.isoformat()}:{len(items)}:{read_fingerprint}"
    else:
        raw = f":{len(items)}:{read_fingerprint}"
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def generate_last_modified(items: list[Any]) -> str | None:
    """Produce an RFC 2822 / IMF-fixdate Last-Modified value."""
    latest = _latest_timestamp(items)
    if latest is None:
        return None
    if latest.tzinfo is None:
        latest = latest.replace(tzinfo=timezone.utc)
    return formatdate(latest.timestamp(), usegmt=True)


def _check_etag(request: Request, etag: str) -> bool:
    raw = request.headers.get("if-none-match", "")
    return raw.strip(' "') == etag


def _check_last_modified(request: Request, last_modified: str) -> bool:
    raw = request.headers.get("if-modified-since")
    if not raw:
        return False
    try:
        ims = parsedate_to_datetime(raw)
        lm = parsedate_to_datetime(last_modified)
        if lm is not None and ims is not None:
            return lm <= ims
    except (TypeError, ValueError, OSError):
        pass
    return False


def check_304(request: Request, items: list[Any]) -> Response | None:
    """Return a 304 Response when the client cache is fresh, else None.

    Call from a route handler::

        items = service.get_collection(...)
        if cached := check_304(request, items):
            return cached
        return [Schema.model_validate(r) for r in items]

    The caller is responsible for adding cache headers to the 200 response
    via :func:`tag_response`.
    """
    etag = generate_etag(items)
    last_modified = generate_last_modified(items)

    if etag and _check_etag(request, etag):
        logger.debug("HTTP cache hit (304) — ETag")
        return Response(status_code=304)

    if last_modified and _check_last_modified(request, last_modified):
        logger.debug("HTTP cache hit (304) — If-Modified-Since")
        return Response(status_code=304)

    logger.debug("HTTP cache miss (200)")
    return None


def tag_response(response: Response, items: list[Any]) -> None:
    """Stamp *response* with ETag / Last-Modified headers derived from *items*."""
    etag = generate_etag(items)
    last_modified = generate_last_modified(items)

    if etag:
        response.headers["ETag"] = f'"{etag}"'
    if last_modified:
        response.headers["Last-Modified"] = last_modified


def generate_etag_from_values(values: dict[str, Any]) -> str:
    """Generate an ETag from a flat dict of values (for single-object responses)."""
    raw = ":".join(f"{k}={v}" for k, v in sorted(values.items()))
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def check_304_from_values(request: Request, values: dict[str, Any]) -> Response | None:
    """Return 304 when a single-object response's ETag matches the client cache."""
    etag = generate_etag_from_values(values)
    if _check_etag(request, etag):
        logger.debug("HTTP cache hit (304) — ETag (values)")
        return Response(status_code=304)
    logger.debug("HTTP cache miss (200) — values")
    return None


def tag_response_from_values(response: Response, values: dict[str, Any]) -> None:
    """Stamp *response* with an ETag header derived from *values*."""
    etag = generate_etag_from_values(values)
    response.headers["ETag"] = f'"{etag}"'
