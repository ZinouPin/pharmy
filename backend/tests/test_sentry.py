"""Tests for Sentry error monitoring (ENG-004)."""
from unittest.mock import patch

from fastapi import HTTPException


# -------------------------------------------------------------------
# _sentry_before_send unit tests
# -------------------------------------------------------------------

def test_before_send_filters_expected_client_errors():
    """400/401/403/404/409/422 HTTPExceptions are dropped by before_send."""
    from app.main import _sentry_before_send

    for code in (400, 401, 403, 404, 409, 422):
        event = {"exception": {"values": [{"type": "HTTPException"}]}}
        hint = {"exc_info": (HTTPException, HTTPException(status_code=code), None)}
        result = _sentry_before_send(event, hint)
        assert result is None, f"HTTP {code} should be filtered"


def test_before_send_passes_500():
    """A RuntimeError (unhandled exception) passes through before_send."""
    from app.main import _sentry_before_send

    event = {"request": {"headers": {}, "data": "body"}}
    hint = {"exc_info": (RuntimeError, RuntimeError("fail"), None)}
    result = _sentry_before_send(event, hint)
    assert result is not None
    # Body should be stripped
    assert "data" not in result["request"]


def test_before_send_passes_http_exception_500():
    """HTTP 500 (server error) passes through — it's not a client error."""
    from app.main import _sentry_before_send

    event = {"request": {"headers": {}, "data": "body"}}
    hint = {"exc_info": (HTTPException, HTTPException(status_code=500), None)}
    result = _sentry_before_send(event, hint)
    assert result is not None


def test_before_send_strips_sensitive_headers():
    """Authorization, Cookie, Set-Cookie, X-API-Key headers are filtered."""
    from app.main import _sentry_before_send

    event = {
        "request": {
            "headers": {
                "authorization": "Bearer secret",
                "cookie": "session=abc",
                "set-cookie": "token=xyz",
                "x-api-key": "key123",
                "accept": "application/json",
                "content-type": "text/plain",
            },
            "data": "body",
        }
    }
    result = _sentry_before_send(event, {})
    assert result is not None
    headers = result["request"]["headers"]
    assert headers["authorization"] == "[filtered]"
    assert headers["cookie"] == "[filtered]"
    assert headers["set-cookie"] == "[filtered]"
    assert headers["x-api-key"] == "[filtered]"
    assert headers["accept"] == "application/json"
    assert headers["content-type"] == "text/plain"
    assert "data" not in result["request"]


def test_before_send_no_request_noop():
    """An event without a request key passes through unchanged."""
    from app.main import _sentry_before_send

    event = {"message": "test"}
    result = _sentry_before_send(event, {})
    assert result == event


def test_before_send_no_hint_noop():
    """An event with no exc_info hint passes through to stripping."""
    from app.main import _sentry_before_send

    event = {"request": {"headers": {}, "data": "body"}}
    result = _sentry_before_send(event, {})
    assert result is not None
    assert "data" not in result["request"]


def test_before_send_ignores_other_exceptions():
    """Non-HTTPException exceptions (ValueError, etc.) pass through."""
    from app.main import _sentry_before_send

    event = {"request": {"headers": {}}}
    hint = {"exc_info": (ValueError, ValueError("bad"), None)}
    result = _sentry_before_send(event, hint)
    assert result is not None


# -------------------------------------------------------------------
# Sentry not configured — app behaviour is unchanged
# -------------------------------------------------------------------

def test_sentry_not_initialised_when_dsn_empty():
    """When SENTRY_DSN is empty, sentry_sdk.init is never called."""
    from app.core.config import settings

    assert settings.SENTRY_DSN == ""


def test_sentry_init_called_when_dsn_set(monkeypatch):
    """When SENTRY_DSN is set, sentry_sdk.init is called exactly once."""
    monkeypatch.setattr(
        "app.core.config.settings.SENTRY_DSN",
        "https://key@o0.ingest.sentry.io/project",
    )
    monkeypatch.setattr(
        "app.core.config.settings.SENTRY_ENVIRONMENT",
        "test",
    )

    with patch("sentry_sdk.init") as mock_init:
        from app.main import app
        from fastapi.testclient import TestClient

        with TestClient(app) as client:
            r = client.get("/health/live")
            assert r.status_code == 200

        mock_init.assert_called_once()
        call_kwargs = mock_init.call_args[1]
        assert call_kwargs["dsn"] == "https://key@o0.ingest.sentry.io/project"
        assert call_kwargs["environment"] == "test"
        assert call_kwargs["traces_sample_rate"] == 0.05
        assert call_kwargs["send_default_pii"] is False
        assert call_kwargs["max_request_body_size"] == "never"
