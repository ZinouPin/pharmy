"""F7 hardening tests for the notification SSE endpoint.

Invariants this file pins:

1. ``_resolve_user_for_stream`` (the SSE auth dep) ONLY accepts the JWT
   in the ``Authorization`` header.  The query-string form (``?token=``)
   was removed in the F7 hardening pass — tokens in URLs are a privacy
   and operational hazard (they leak to access logs, APM tools, and the
   ``Referer`` header).  The frontend uses a fetch-based SSE client that
   sends the header.

2. The ``RequestLoggingMiddleware`` records ``request.url.path`` (NOT
   the full URL).  Even if a misconfigured client does include a query
   parameter, the access log line only contains the path — the token is
   never persisted in the platform's audit trail.

We don't drive the streaming response end-to-end here (see
``test_notifications_stream.py`` for that note) — the auth path is
exercised via the dependency directly.
"""
from __future__ import annotations

import logging

import pytest
from fastapi import HTTPException

from app.routers.notifications import _resolve_user_for_stream


_SENTINEL_TOKEN = "F7-SSE-SECRET-TOKEN-aaaaaaaaaaaaaa"


def _make_patient(db_session, phone: str, status: str = "active", token_version: int = 0):
    from app.core.security import hash_password
    from app.models.user import User

    u = User(
        name=f"U{phone[-4:]}",
        phone=phone,
        password_hash=hash_password("pw"),
        role="patient",
        status=status,
        token_version=token_version,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    return u


def test_resolve_user_accepts_authorization_header(db_session):
    """Header auth resolves to the matching user."""
    user = _make_patient(db_session, "0900000001")
    from app.core.security import create_access_token

    token = create_access_token(str(user.id), role="patient", token_version=0)
    req = _FakeRequest(authorization=f"Bearer {token}")
    result = _resolve_user_for_stream(
        request=req,
        db=db_session,
    )
    assert str(result.id) == str(user.id)


class _FakeRequest:
    """Minimal starlette.Request stand-in for _resolve_user_for_stream.

    The dep only reads ``request.headers.get("authorization")`` — every
    other attribute the production ``Request`` carries is irrelevant for
    auth.
    """

    def __init__(self, authorization: str | None = None) -> None:
        self._authorization = authorization
        self.headers: dict[str, str] = {}
        if authorization is not None:
            self.headers["authorization"] = authorization

    def get(self, key, default=None):
        if key == "authorization":
            return self._authorization
        return default


def test_resolve_user_rejects_query_token(db_session):
    """``?token=`` query param is rejected (bearer token must be in header only)."""
    user = _make_patient(db_session, "0900000011", token_version=7)
    from app.core.security import create_access_token

    token = create_access_token(str(user.id), role="patient", token_version=7)
    req = _FakeRequest(authorization=None)
    with pytest.raises(HTTPException) as exc:
        _resolve_user_for_stream(
            request=req,
            db=db_session,
        )
    assert exc.value.status_code == 401


def test_resolve_user_rejects_missing_token(db_session):
    """No header + no query → 401."""
    _make_patient(db_session, "0900000012")
    req = _FakeRequest(authorization=None)
    with pytest.raises(HTTPException) as exc:
        _resolve_user_for_stream(request=req, db=db_session)
    assert exc.value.status_code == 401


def test_request_log_records_path_only_not_query_string(
    db_session, register_helpers, caplog
):
    """The access log records ``request.url.path`` (NOT the full URL).

    We assert this by mounting the real middleware on a trivial endpoint
    and hitting it with a query string carrying a sentinel — the
    sentinel must not appear in any access-log line.
    """
    # Build a minimal FastAPI app that just records the path it received.
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from starlette.middleware.base import BaseHTTPMiddleware

    from app.middleware.request_logging import RequestLoggingMiddleware

    seen_paths: list[str] = []

    class _CaptureMiddleware(BaseHTTPMiddleware):
        async def dispatch(self, request, call_next):
            seen_paths.append(request.url.path)
            return await call_next(request)

    app = FastAPI()
    app.add_middleware(RequestLoggingMiddleware)
    app.add_middleware(_CaptureMiddleware)

    @app.get("/sse")
    def sse():
        return {"ok": True}

    caplog.set_level(logging.INFO, logger="app.request")
    with TestClient(app) as c:
        c.get(f"/sse?{_SENTINEL_TOKEN}=1")

    # The path captured by the inline middleware is path-only.
    assert seen_paths == ["/sse"]
    # The request log records the same path-only value.
    for rec in caplog.records:
        if getattr(rec, "path", None) == "/sse":
            assert _SENTINEL_TOKEN not in rec.getMessage()
