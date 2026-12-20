"""Cache service tests (ENG-013).

Unit tests mock Redis via ``mock.patch`` — no running Redis required.
Integration tests verify cache behaviour through the service layer.
"""
import json
from unittest import mock

import pytest

from app.services.cache_service import CacheService, cache


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(autouse=True)
def _reset_cache():
    """Ensure each test starts with a fresh cache singleton state."""
    cache._client = None
    cache._enabled = False
    # Restore original settings after test
    from app.core.config import settings
    orig_url = settings.REDIS_URL
    orig_enabled = settings.CACHE_ENABLED
    yield
    settings.REDIS_URL = orig_url
    settings.CACHE_ENABLED = orig_enabled


@pytest.fixture
def mock_redis():
    """Patch the cache service's Redis client with a MagicMock."""
    fake_redis = mock.MagicMock()
    fake_redis.ping.return_value = True
    with mock.patch("redis.from_url", return_value=fake_redis):
        with mock.patch.object(cache, "_client", fake_redis):
            cache._enabled = True
            yield fake_redis


# ---------------------------------------------------------------------------
# Initialisation
# ---------------------------------------------------------------------------

class TestInit:
    def test_disabled_when_no_url(self):
        from app.core.config import settings
        settings.REDIS_URL = ""
        svc = CacheService()
        assert svc._client is None
        assert svc._enabled is False

    def test_disabled_when_cache_enabled_false(self):
        from app.core.config import settings
        settings.REDIS_URL = "redis://localhost:6379/0"
        settings.CACHE_ENABLED = False
        svc = CacheService()
        assert svc._client is None
        assert svc._enabled is False

    def test_connection_failure_logs_warning(self):
        from app.core.config import settings
        settings.REDIS_URL = "redis://localhost:6379/0"
        settings.CACHE_ENABLED = True
        with mock.patch("redis.from_url", side_effect=ConnectionError("refused")):
            svc = CacheService()
            assert svc._client is None
            assert svc._enabled is False


# ---------------------------------------------------------------------------
# Low-level operations
# ---------------------------------------------------------------------------

class TestLowLevel:
    def test_get_returns_none_when_disabled(self):
        assert cache.get("x") is None

    def test_set_is_noop_when_disabled(self):
        cache.set("x", "y")  # should not raise

    def test_get_hit(self, mock_redis):
        mock_redis.get.return_value = "hello"
        assert cache.get("greeting") == "hello"

    def test_get_miss(self, mock_redis):
        mock_redis.get.return_value = None
        assert cache.get("missing") is None

    def test_get_redis_error_returns_none(self, mock_redis):
        mock_redis.get.side_effect = ConnectionError("down")
        assert cache.get("key") is None

    def test_set_calls_setex_with_ttl(self, mock_redis):
        cache.set("k", "v", ttl=60)
        mock_redis.setex.assert_called_once_with("k", 60, "v")

    def test_set_calls_set_without_ttl(self, mock_redis):
        cache.set("k", "v")
        mock_redis.set.assert_called_once_with("k", "v")

    def test_set_redis_error_is_silent(self, mock_redis):
        mock_redis.set.side_effect = ConnectionError("down")
        cache.set("k", "v")  # must not raise

    def test_delete(self, mock_redis):
        cache.delete("k")
        mock_redis.delete.assert_called_once_with("k")

    def test_exists(self, mock_redis):
        mock_redis.exists.return_value = 1
        assert cache.exists("k") is True

    def test_exists_miss(self, mock_redis):
        mock_redis.exists.return_value = 0
        assert cache.exists("k") is False

    def test_exists_redis_error(self, mock_redis):
        mock_redis.exists.side_effect = ConnectionError
        assert cache.exists("k") is False

    def test_delete_pattern(self, mock_redis):
        mock_redis.scan.side_effect = [
            (0, ["a", "b"]),
        ]
        cache.delete_pattern("user:*")
        mock_redis.delete.assert_called_once_with("a", "b")


# ---------------------------------------------------------------------------
# JSON helpers
# ---------------------------------------------------------------------------

class TestJson:
    def test_get_json_parses(self, mock_redis):
        mock_redis.get.return_value = '{"a": 1}'
        assert cache.get_json("key") == {"a": 1}

    def test_get_json_none(self, mock_redis):
        mock_redis.get.return_value = None
        assert cache.get_json("key") is None

    def test_get_json_invalid(self, mock_redis):
        mock_redis.get.return_value = "not-json"
        assert cache.get_json("key") is None

    def test_set_json_serializes(self, mock_redis):
        cache.set_json("key", {"b": 2}, ttl=30)
        mock_redis.setex.assert_called_once_with("key", 30, json.dumps({"b": 2}))


# ---------------------------------------------------------------------------
# Convenience: user auth
# ---------------------------------------------------------------------------

class TestUserAuth:
    def test_get_user_auth_hit(self, mock_redis):
        mock_redis.get.return_value = json.dumps({"token_version": 5, "status": "active"})
        val = cache.get_user_auth("uid-1")
        assert val["token_version"] == 5
        assert val["status"] == "active"

    def test_set_user_auth(self, mock_redis):
        cache.set_user_auth("uid-1", {"token_version": 5, "status": "active"})
        # Should call setex with the key including the uuid
        args, kwargs = mock_redis.setex.call_args
        assert "user:" in args[0]
        assert args[1] == 900  # TTL_TOKEN_VERSION
        assert json.loads(args[2])["token_version"] == 5

    def test_delete_user_auth(self, mock_redis):
        cache.delete_user_auth("uid-1")
        # Should delete both the auth key and the token_version key
        assert mock_redis.delete.call_count == 2


# ---------------------------------------------------------------------------
# Convenience: unread count
# ---------------------------------------------------------------------------

class TestUnreadCount:
    def test_get_unread_count_hit(self, mock_redis):
        mock_redis.get.return_value = "42"
        assert cache.get_unread_count("uid-1") == 42

    def test_get_unread_count_miss(self, mock_redis):
        mock_redis.get.return_value = None
        assert cache.get_unread_count("uid-1") is None

    def test_set_unread_count(self, mock_redis):
        cache.set_unread_count("uid-1", 7)
        mock_redis.setex.assert_called_once()
        args = mock_redis.setex.call_args[0]
        assert "notifications:" in args[0]
        assert args[2] == "7"

    def test_delete_unread_count(self, mock_redis):
        cache.delete_unread_count("uid-1")
        mock_redis.delete.assert_called_once()


# ---------------------------------------------------------------------------
# Integration-style: service-level caching (token_version, notification count,
# dashboard stats)
# ---------------------------------------------------------------------------

class TestServiceIntegration:
    """Verify that service methods interact with the cache correctly."""

    def test_get_current_user_populates_cache(self, client, db_session):
        """After a successful auth, the user auth info is cached."""
        from app.services.cache_service import cache as svc_cache
        with mock.patch.object(svc_cache, "_enabled", True) as enabled:
            with mock.patch.object(svc_cache, "_client") as mock_cli:
                mock_cli.get.return_value = None
                from app.core.security import hash_password
                from app.models.user import User
                u = User(name="CacheTest", phone="0990002001",
                         password_hash=hash_password("SuperSecret1"),
                         role="patient", status="active", token_version=0)
                db_session.add(u); db_session.commit(); db_session.refresh(u)
                r = client.post("/auth/login", json={
                    "phone": "0990002001", "password": "SuperSecret1",
                })
                assert r.status_code == 200, r.text
                h = {"Authorization": f"Bearer {r.json()['access_token']}"}
                client.get("/requests/me", headers=h)
                set_calls = [c for c in mock_cli.setex.mock_calls
                             if "user:" in str(c)]
                assert len(set_calls) >= 1

    def test_unread_count_cached(self, client, db_session):
        """Notification unread count is cached after first read."""
        from app.services.cache_service import cache as svc_cache
        from app.core.security import hash_password
        from app.models.user import User
        from app.models.notification import Notification

        u = User(name="NotifCached", phone="0990002002",
                 password_hash=hash_password("SuperSecret1"),
                 role="patient", status="active", token_version=0)
        db_session.add(u); db_session.commit(); db_session.refresh(u)
        n = Notification(user_id=u.id, type="test", title="T", message="M")
        db_session.add(n); db_session.commit()

        with mock.patch.object(svc_cache, "_enabled", True) as enabled:
            with mock.patch.object(svc_cache, "_client") as mock_cli:
                mock_cli.get.return_value = None
                r = client.post("/auth/login", json={
                    "phone": "0990002002", "password": "SuperSecret1",
                })
                h = {"Authorization": f"Bearer {r.json()['access_token']}"}
                resp = client.get("/notifications/unread-count", headers=h)
                assert resp.status_code == 200
                set_calls = [c for c in mock_cli.setex.mock_calls
                             if "notifications:" in str(c)]
                assert len(set_calls) >= 1

    def test_dashboard_stats_cached(self, client, db_session):
        """Admin dashboard stats are cached after first read."""
        from app.services.cache_service import cache as svc_cache
        from app.core.security import hash_password
        from app.models.user import User

        admin = User(name="AdminCached", phone="0990002003",
                     password_hash=hash_password("SuperSecret1"),
                     role="admin", status="active", token_version=0)
        db_session.add(admin); db_session.commit(); db_session.refresh(admin)
        r = client.post("/auth/login", json={
            "phone": "0990002003", "password": "SuperSecret1",
        })
        h = {"Authorization": f"Bearer {r.json()['access_token']}"}

        with mock.patch.object(svc_cache, "_enabled", True) as enabled:
            with mock.patch.object(svc_cache, "_client") as mock_cli:
                mock_cli.get.return_value = None
                resp = client.get("/admin/dashboard", headers=h)
                assert resp.status_code == 200
                set_calls = [c for c in mock_cli.setex.mock_calls
                             if "dashboard:stats" in str(c)]
                assert len(set_calls) >= 1

    def test_cache_fallback_on_redis_down(self, client, db_session):
        """Application continues normally when Redis is unavailable."""
        from app.services.cache_service import cache as svc_cache
        with mock.patch.object(svc_cache, "get", return_value=None):
            with mock.patch.object(svc_cache, "set", return_value=None):
                with mock.patch.object(svc_cache, "set_json", return_value=None):
                    from app.core.security import hash_password
                    from app.models.user import User

                    u = User(name="Fallback", phone="0990002004",
                             password_hash=hash_password("SuperSecret1"),
                             role="patient", status="active", token_version=0)
                    db_session.add(u); db_session.commit(); db_session.refresh(u)
                    r = client.post("/auth/login", json={
                        "phone": "0990002004", "password": "SuperSecret1",
                    })
                    assert r.status_code == 200, r.text
                    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
                    resp = client.get("/requests/me", headers=h)
                    assert resp.status_code == 200
