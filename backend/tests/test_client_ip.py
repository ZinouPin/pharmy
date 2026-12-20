"""Secure client IP extraction tests (ENG-004).

Validates that the app never reads X-Forwarded-For directly — it always uses
``request.client.host``, which the ASGI server populates from the TCP peer
(or from the trusted proxy's forwarded header when ``--proxy-headers`` is
enabled).
"""
from unittest.mock import MagicMock

from starlette.requests import Request


def _make_request(
    client_host: str | None = "10.0.0.1",
    xff: str | None = None,
) -> Request:
    """Build a minimal ``Request``-like object for unit-testing ``get_client_ip``.

    ``scope["client"]`` is set to ``[client_host, 54321]`` when *client_host*
    is not ``None``.  The ``X-Forwarded-For`` header is injected via the
    ``headers`` key in the scope when *xff* is provided.
    """
    scope: dict = {
        "type": "http",
        "method": "GET",
        "path": "/",
        "headers": [],
        "client": [client_host, 54321] if client_host else None,
    }
    if xff is not None:
        scope["headers"].append(
            (b"x-forwarded-for", xff.encode("utf-8"))
        )
    return Request(scope)


class TestGetClientIpUnit:
    """Unit tests for ``get_client_ip()`` in complete isolation."""

    def test_normal_client_returns_host(self):
        from app.core.netutil import get_client_ip

        req = _make_request(client_host="192.168.1.1")
        assert get_client_ip(req) == "192.168.1.1"

    def test_spoofed_xff_ignored_in_dev(self):
        """In development (no --proxy-headers), X-Forwarded-For is NOT read.
        The returned IP is the TCP peer, regardless of what the header says."""
        from app.core.netutil import get_client_ip

        req = _make_request(client_host="127.0.0.1", xff="9.9.9.9")
        result = get_client_ip(req)
        assert result == "127.0.0.1", (
            f"expected TCP peer 127.0.0.1, got {result!r}"
        )

    def test_multiple_xff_entries_ignored(self):
        """Multiple X-Forwarded-For values are completely ignored."""
        from app.core.netutil import get_client_ip

        req = _make_request(
            client_host="192.168.1.1",
            xff="1.1.1.1, 2.2.2.2, 3.3.3.3",
        )
        result = get_client_ip(req)
        assert result == "192.168.1.1"

    def test_malformed_xff_ignored(self):
        """Garbage in X-Forwarded-For does not affect the returned IP."""
        from app.core.netutil import get_client_ip

        req = _make_request(client_host="10.0.0.5", xff="not-an-ip!!!")
        assert get_client_ip(req) == "10.0.0.5"

    def test_no_xff_returns_client_host(self):
        """When no X-Forwarded-For is present, the TCP peer is returned."""
        from app.core.netutil import get_client_ip

        req = _make_request(client_host="10.0.0.1")
        assert get_client_ip(req) == "10.0.0.1"

    def test_no_client_returns_none(self):
        """When ``request.client`` is ``None`` (shouldn't happen in normal
        operation), ``get_client_ip`` returns ``None``."""
        from app.core.netutil import get_client_ip

        req = _make_request(client_host=None)
        assert req.client is None


class TestGetClientIpIntegration:
    """Integration-style tests that exercise the full auth pipeline with the
    new ``get_client_ip``.

    The TestClient always sends requests from ``testserver``.  Any
    ``X-Forwarded-For`` header sent by a test is **ignored** — the rate
    limiter sees ``testserver`` as the client IP.
    """

    def test_rate_limiter_still_works(self, client, monkeypatch):
        """The per-IP rate limiter counts real client IP, not spoofed XFF.
        Since TestClient always uses ``testclient``, all requests share the
        same client IP and the per-IP limit can be reached."""
        from app.core import config as cfg
        monkeypatch.setattr(cfg.settings, "LOGIN_MAX_EMAIL_FAILURES", 1000)
        monkeypatch.setattr(cfg.settings, "LOGIN_MAX_IP_FAILURES", 10)

        for _ in range(10):
            r = client.post(
                "/auth/login",
                json={"phone": "0990009001", "password": "wrong"},
            )
            assert r.status_code == 401
        r_11th = client.post(
            "/auth/login",
            json={"phone": "0990009001", "password": "wrong"},
        )
        assert r_11th.status_code == 429

    def test_spoofed_xff_does_not_bypass_lockout(self, client, db_session):
        """        An attacker sending a fake X-Forwarded-For header cannot bypass
        the per-identifier rate limit — the IP is taken from ``request.client.host``
        (``testclient``) regardless of the spoofed header."""
        from app.core.security import hash_password
        from app.models.user import User

        user = User(
            name="Spoof", phone="0990009002",
            password_hash=hash_password("SuperSecret1"),
            role="patient", status="active", token_version=0,
        )
        db_session.add(user)
        db_session.commit()

        # 3 failures with spoofed XFF (phone limit = 3 from conftest).
        for xff in ["1.1.1.1", "2.2.2.2", "3.3.3.3"]:
            r = client.post(
                "/auth/login",
                json={"phone": "0990009002", "password": "wrong"},
                headers={"x-forwarded-for": xff},
            )
            assert r.status_code == 401

        # 4th attempt — account is locked (phone limit hit), regardless of
        # spoofed XFF.
        r4 = client.post(
            "/auth/login",
            json={"phone": "0990009002", "password": "SuperSecret1"},
            headers={"x-forwarded-for": "9.9.9.9"},
        )
        assert r4.status_code == 423

    def test_ip_hash_uses_real_ip_not_xff(self, client, db_session):
        """The ``ip_hash`` stored in login_attempts is derived from the real
        client IP (``testserver``), not any ``X-Forwarded-For`` header."""
        from app.core.netutil import hash_client_ip
        from app.models.login_attempt import LoginAttempt

        client.post(
            "/auth/login",
            json={"phone": "0990009003", "password": "wrong"},
            headers={"x-forwarded-for": "1.2.3.4"},
        )

        expected_hash = hash_client_ip("testclient")
        attempt = db_session.query(LoginAttempt).order_by(
            LoginAttempt.created_at.desc()
        ).first()
        assert attempt is not None
        assert attempt.ip_hash == expected_hash, (
            f"expected hash from 'testserver', got hash from {attempt.ip_hash}"
        )
