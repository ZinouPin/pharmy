"""CORS origin validation tests (F7.1 Part 2).

Drives ``validate_cors_origins`` directly (with monkeypatched settings) so the
full matrix of valid/invalid origins is covered without needing to boot the
whole app. The app-wiring is exercised by every other test in the suite
(importing ``app.main`` calls ``validate_cors_origins()`` at module load).
"""
import pytest

from app.core import config as _config
from app.core.config import SettingsError, _validate_single_origin, validate_cors_origins


# ---------------------------------------------------------------------------
# single-origin validation
# ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    "origin",
    [
        "http://localhost:3000",
        "https://app.example.com",
        "https://example.com:8443",
        "HTTP://EXAMPLE.COM",  # scheme is case-insensitive
    ],
)
def test_valid_origin_accepted(origin):
    assert _validate_single_origin(origin)


@pytest.mark.parametrize(
    "origin",
    [
        "htps://example.com",          # typo'd scheme
        "ftp://example.com",           # wrong scheme
        "example.com",                 # missing scheme
        "localhost",                   # bare hostname, no scheme
        "abc",                         # garbage
        "https://example.com?abc",     # query string
        "https://example.com/#home",   # fragment
        "https://example.com/path",    # path
        "https://example.com;p",       # params
        "",                            # empty
        "  ",                          # whitespace only
    ],
)
def test_invalid_origin_rejected(origin):
    with pytest.raises(SettingsError):
        _validate_single_origin(origin)


def test_valid_origin_normalised_with_trailing_slash():
    assert _validate_single_origin("https://example.com") == "https://example.com/"
    # Already-trailing-slash is idempotent.
    assert _validate_single_origin("https://example.com/") == "https://example.com/"


# ---------------------------------------------------------------------------
# multi-origin list validation
# ---------------------------------------------------------------------------


def test_multiple_valid_origins_returned(monkeypatch):
    monkeypatch.setattr(
        _config.settings, "FRONTEND_URL",
        "https://a.example.com, http://localhost:3000 ,https://b.example.com:8443",
    )
    result = validate_cors_origins()
    assert result == [
        "https://a.example.com/",
        "http://localhost:3000/",
        "https://b.example.com:8443/",
    ]


def test_duplicate_origins_deduped(monkeypatch):
    monkeypatch.setattr(
        _config.settings, "FRONTEND_URL",
        "https://example.com, https://example.com/, https://example.com",
    )
    assert validate_cors_origins() == ["https://example.com/"]


def test_empty_frontend_url_rejected(monkeypatch):
    monkeypatch.setattr(_config.settings, "FRONTEND_URL", "")
    with pytest.raises(SettingsError, match="required"):
        validate_cors_origins()


def test_one_bad_origin_among_good_fails(monkeypatch):
    monkeypatch.setattr(
        _config.settings, "FRONTEND_URL",
        "https://example.com, abc, https://other.com",
    )
    with pytest.raises(SettingsError):
        validate_cors_origins()
