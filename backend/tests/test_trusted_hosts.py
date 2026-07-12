"""TrustedHostMiddleware tests (ENG-003)."""
import os

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.core.config import SettingsError


class TestMiddlewareBehaviour:
    """Host validation via TrustedHostMiddleware — tested with an isolated
    FastAPI app so we can use *any* allowed_hosts list without polluting the
    main test suite's TestClient."""

    @staticmethod
    def _make_app(allowed_hosts: list[str]) -> TestClient:
        from starlette.middleware.trustedhost import TrustedHostMiddleware

        app = FastAPI()

        @app.get("/")
        def root():
            return {"ok": True}

        app.add_middleware(TrustedHostMiddleware, allowed_hosts=allowed_hosts)
        return TestClient(app)

    def test_valid_host_accepted(self):
        client = self._make_app(["example.com"])
        r = client.get("/", headers={"Host": "example.com"})
        assert r.status_code == 200
        assert r.json() == {"ok": True}

    def test_invalid_host_rejected(self):
        client = self._make_app(["example.com"])
        r = client.get("/", headers={"Host": "evil.com"})
        assert r.status_code == 400
        assert "Invalid host header" in r.text

    @pytest.mark.parametrize("host", ["localhost", "127.0.0.1"])
    def test_dev_default_hosts(self, host):
        """The development defaults should be accepted."""
        client = self._make_app(["localhost", "127.0.0.1", "::1"])
        r = client.get("/", headers={"Host": host})
        assert r.status_code == 200, f"expected {host} to be allowed"

    def test_wildcard_bypasses_validation(self):
        """'*' in allowed_hosts allows any host."""
        client = self._make_app(["*"])
        r = client.get("/", headers={"Host": "anything.xyz"})
        assert r.status_code == 200


class TestValidateTrustedHosts:
    """Direct tests of validate_trusted_hosts() — the function that runs at
    startup to produce the allowed_hosts list for the middleware."""

    @staticmethod
    def _set(monkeypatch, environment, trusted_hosts):
        monkeypatch.setattr("app.core.config.settings.ENVIRONMENT", environment)
        monkeypatch.setattr(
            "app.core.config.settings.TRUSTED_HOSTS", trusted_hosts
        )

    def test_production_empty_raises(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "production", "")
        with pytest.raises(SettingsError, match="TRUSTED_HOSTS is required"):
            validate_trusted_hosts()

    def test_production_only_whitespace_raises(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "production", "  ,  ,  ")
        with pytest.raises(SettingsError, match="TRUSTED_HOSTS is required"):
            validate_trusted_hosts()

    def test_production_explicit_hosts_ok(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "production", "api.example.com,www.example.com")
        result = validate_trusted_hosts()
        assert result == ["api.example.com", "www.example.com"]

    def test_development_empty_returns_defaults(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "development", "")
        result = validate_trusted_hosts()
        assert result == ["localhost", "127.0.0.1", "::1"]

    def test_development_explicit_uses_provided(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "development", "dev.example.com")
        result = validate_trusted_hosts()
        assert result == ["dev.example.com"]

    def test_wildcard_returns_wildcard(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "production", "*")
        result = validate_trusted_hosts()
        assert result == ["*"]

    def test_whitespace_trimmed(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "production", "  a.example.com ,  b.example.com  ")
        result = validate_trusted_hosts()
        assert result == ["a.example.com", "b.example.com"]

    def test_empty_entries_skipped(self, monkeypatch):
        from app.core.config import validate_trusted_hosts

        self._set(monkeypatch, "production", "a.example.com,,b.example.com")
        result = validate_trusted_hosts()
        assert result == ["a.example.com", "b.example.com"]
