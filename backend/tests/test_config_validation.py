"""Centralised startup config validation tests (F7.1 Part 5).

``validate_security_config`` is the fail-fast gate run at the top of the app
lifespan. Each test corrupts one security-critical setting (via monkeypatch on
the module-level ``settings``) and asserts the validator raises
``SettingsError`` before the app would serve a request.
"""
import pytest

from app.core import config as _config
from app.core.config import SettingsError, validate_security_config

# A known-good JWT secret (>=32 chars, not a known placeholder) for the happy
# path and as the base we corrupt in individual tests.
_GOOD_JWT = "x" * 48


def _set_good(monkeypatch, tmp_path):
    """Set every security-critical setting to a valid value."""
    monkeypatch.setattr(_config.settings, "JWT_SECRET_KEY", _GOOD_JWT)
    monkeypatch.setattr(_config.settings, "DATABASE_URL", "sqlite:///x.db")
    monkeypatch.setattr(_config.settings, "FRONTEND_URL", "https://example.com")
    monkeypatch.setattr(_config.settings, "ACCESS_TOKEN_EXPIRE_MINUTES", 15)
    upload = tmp_path / "uploads"
    monkeypatch.setattr(_config.settings, "UPLOAD_DIR", str(upload))


def test_valid_config_passes(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    # Should not raise.
    validate_security_config()


def test_missing_jwt_secret_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "JWT_SECRET_KEY", "")
    with pytest.raises(SettingsError):
        validate_security_config()


def test_short_jwt_secret_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "JWT_SECRET_KEY", "short")
    with pytest.raises(SettingsError):
        validate_security_config()


def test_known_insecure_jwt_secret_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "JWT_SECRET_KEY", "changeme")
    with pytest.raises(SettingsError):
        validate_security_config()


def test_missing_database_url_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "DATABASE_URL", "")
    with pytest.raises(SettingsError, match="DATABASE_URL"):
        validate_security_config()


def test_invalid_frontend_url_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "FRONTEND_URL", "localhost")
    with pytest.raises(SettingsError):
        validate_security_config()


def test_non_positive_token_expiry_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "ACCESS_TOKEN_EXPIRE_MINUTES", 0)
    with pytest.raises(SettingsError, match="ACCESS_TOKEN_EXPIRE_MINUTES"):
        validate_security_config()


def test_uncreatable_upload_dir_rejected(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    # Point UPLOAD_DIR at a path whose parent is a file, so mkdir fails.
    blocker = tmp_path / "blocker"
    blocker.write_text("not a dir")
    monkeypatch.setattr(_config.settings, "UPLOAD_DIR", str(blocker / "child"))
    with pytest.raises(SettingsError, match="UPLOAD_DIR"):
        validate_security_config()


# --- REFRESH_TOKEN_PEPPER ---

def test_refresh_pepper_required_in_production(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "ENVIRONMENT", "production")
    monkeypatch.setattr(_config.settings, "REFRESH_TOKEN_PEPPER", "")
    with pytest.raises(SettingsError, match="REFRESH_TOKEN_PEPPER"):
        validate_security_config()


def test_refresh_pepper_rejects_placeholder(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "REFRESH_TOKEN_PEPPER", "changeme")
    with pytest.raises(SettingsError, match="REFRESH_TOKEN_PEPPER"):
        validate_security_config()


def test_refresh_pepper_rejects_short(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "REFRESH_TOKEN_PEPPER", "x" * 16)
    with pytest.raises(SettingsError, match="REFRESH_TOKEN_PEPPER"):
        validate_security_config()


def test_refresh_pepper_accepted_when_32_plus(monkeypatch, tmp_path):
    _set_good(monkeypatch, tmp_path)
    monkeypatch.setattr(_config.settings, "REFRESH_TOKEN_PEPPER", "a" * 32)
    # Should not raise.
    validate_security_config()
