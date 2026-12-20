"""Fault-tolerant Redis cache layer (ENG-013).

Always fails open: if Redis is unavailable, misconfigured, or returns an error,
the cache silently degrades to a no-op and the caller falls back to the database.
No Redis exception ever propagates into business logic.

Phase F9.1 Part 5: every public method emits a ``redis_operations_total``
counter labeled by ``operation`` (the public method name — ``get``,
``set``, ``delete``, ...) and ``status`` (``success`` / ``miss`` / ``failure``).
The metrics are recorded in the same ``REGISTRY`` exposed at ``/metrics``.
"""
import asyncio
import json
import logging
from typing import Any

from app.core.config import settings

logger = logging.getLogger(__name__)


def _record_redis_metric(operation: str, status: str) -> None:
    """Best-effort increment of the Redis operations counter.

    Wrapped in try/except because a metrics exporter outage must NEVER
    translate into a cache outage — the cache is the safety net for the
    database, and the database is the source of truth.
    """
    try:
        from app.core.metrics import redis_operations_total

        redis_operations_total.labels(operation=operation, status=status).inc()
    except Exception:  # noqa: BLE001
        pass

# Cache key prefixes (consistent naming convention).
KEY_USER_AUTH = "user:{id}:auth_info"
KEY_TOKEN_VERSION = "user:{id}:token_version"
KEY_UNREAD_COUNT = "notifications:{user_id}:unread_count"
KEY_DASHBOARD_STATS = "dashboard:stats"
KEY_OPS_DASHBOARD = "admin:ops:dashboard"
KEY_OPS_HEALTH = "admin:health"

# TTL values in seconds.
TTL_TOKEN_VERSION = 900      # 15 minutes
TTL_UNREAD_COUNT = 300       # 5 minutes
TTL_DASHBOARD_STATS = 60     # 60 seconds


class CacheService:
    """Thin wrapper around a Redis client. Every method is a safe no-op when
    Redis is unavailable."""

    def __init__(self) -> None:
        self._client: Any = None
        self._enabled = False
        self._init_client()

    # ------------------------------------------------------------------
    # initialisation
    # ------------------------------------------------------------------

    def _init_client(self) -> None:
        if not settings.REDIS_URL:
            logger.info("Redis cache disabled (no REDIS_URL configured)")
            _record_redis_metric("init", "disabled")
            return
        if not settings.CACHE_ENABLED:
            logger.info("Redis cache disabled by CACHE_ENABLED=False")
            _record_redis_metric("init", "disabled")
            return
        try:
            import redis as redis_mod

            self._client = redis_mod.from_url(
                settings.REDIS_URL,
                decode_responses=True,
                socket_connect_timeout=2,
                socket_timeout=2,
            )
            self._client.ping()
            self._enabled = True
            _record_redis_metric("init", "success")
            logger.info("Redis cache enabled")
        except Exception:
            self._client = None
            self._enabled = False
            _record_redis_metric("init", "failure")
            logger.warning("Redis cache disabled — connection failed")

    # ------------------------------------------------------------------
    # low-level primitives
    # ------------------------------------------------------------------

    def get(self, key: str) -> str | None:
        if not self._enabled or self._client is None:
            return None
        try:
            value = self._client.get(key)
            _record_redis_metric("get", "hit" if value is not None else "miss")
            return value
        except Exception:
            logger.warning("Redis get failed for key=%s", key, exc_info=True)
            _record_redis_metric("get", "failure")
            return None

    def set(self, key: str, value: str, ttl: int | None = None) -> None:
        if not self._enabled or self._client is None:
            return
        try:
            if ttl is not None:
                self._client.setex(key, ttl, value)
            else:
                self._client.set(key, value)
            _record_redis_metric("set", "success")
        except Exception:
            logger.warning("Redis set failed for key=%s", key, exc_info=True)
            _record_redis_metric("set", "failure")

    def delete(self, key: str) -> None:
        if not self._enabled or self._client is None:
            return
        try:
            self._client.delete(key)
            _record_redis_metric("delete", "success")
        except Exception:
            logger.warning("Redis delete failed for key=%s", key, exc_info=True)
            _record_redis_metric("delete", "failure")

    def exists(self, key: str) -> bool:
        if not self._enabled or self._client is None:
            return False
        try:
            result = bool(self._client.exists(key))
            _record_redis_metric("exists", "success")
            return result
        except Exception:
            _record_redis_metric("exists", "failure")
            return False

    def ping(self) -> tuple[bool, str]:
        """Readiness probe (Phase F9 Part 5).

        PING the Redis server. Returns ``(True, "ok")`` on a clean
        PONG, ``(True, "disabled")`` when Redis is intentionally
        disabled (a valid config — the LB should not flip the pod
        out of rotation just because caching is off), and
        ``(False, "error: ...")`` on any other failure.

        The call uses the client's per-call socket_timeout (2 s,
        set in ``_init_client``) so a slow Redis cannot stall the
        LB's HTTP probe past its own timeout.
        """
        if not self._enabled or self._client is None:
            return True, "disabled"
        try:
            pong = self._client.ping()
            if pong is True or pong == "PONG":
                _record_redis_metric("ping", "success")
                return True, "ok"
            _record_redis_metric("ping", "failure")
            return False, f"unexpected ping response: {pong!r}"
        except Exception as exc:  # noqa: BLE001
            _record_redis_metric("ping", "failure")
            return False, f"error: {exc}"

    async def aclose(self) -> None:
        """Async close — release the connection pool (Phase F9 Part 4).

        Called from the FastAPI lifespan shutdown. Safe to call when
        the client is disabled or already closed. ``aclose`` is the
        async equivalent of ``close``; for sync redis clients
        ``redis-py`` also exposes it.
        """
        client = getattr(self, "_client", None)
        if client is None:
            return
        close = getattr(client, "aclose", None) or getattr(client, "close", None)
        if close is None:
            return
        try:
            result = close()
            # ``aclose`` returns a coroutine in redis-py >= 5.0.
            if asyncio.iscoroutine(result):
                await result
        except Exception:  # noqa: BLE001
            logger.exception("Redis aclose failed during shutdown")

    def incr_with_ttl(self, key: str, ttl: int) -> int | None:
        """Atomically increment a counter and set its TTL on first increment.

        Used by the upload rate limiter for a race-safe per-key count: Redis
        ``INCR`` is atomic, and ``EXPIRE`` is only applied when the key is new
        (so the window starts on the first attempt). Returns the new count, or
        ``None`` when Redis is unavailable (the caller then falls back to the
        DB-based count, which is best-effort but still bounded).
        """
        if not self._enabled or self._client is None:
            return None
        try:
            pipe = self._client.pipeline()
            pipe.incr(key)
            pipe.expire(key, ttl, nx=True)  # only set TTL if the key is new
            results = pipe.execute()
            # results[0] is the new count (int); results[1] is the expire bool.
            count = results[0]
            _record_redis_metric("incr_with_ttl", "success")
            return int(count) if count is not None else None
        except Exception:
            logger.warning(
                "Redis incr_with_ttl failed for key=%s", key, exc_info=True
            )
            _record_redis_metric("incr_with_ttl", "failure")
            return None

    def ttl(self, key: str) -> int | None:
        """Return the remaining TTL (seconds) for ``key``, or None if Redis is
        unavailable / the key has no TTL / the key is missing."""
        if not self._enabled or self._client is None:
            return None
        try:
            value = self._client.ttl(key)
            _record_redis_metric("ttl", "success")
            return value
        except Exception:
            _record_redis_metric("ttl", "failure")
            return None

    def delete_pattern(self, pattern: str) -> None:
        """Delete all keys matching ``pattern`` (SCAN + DEL)."""
        if not self._enabled or self._client is None:
            return
        try:
            cursor = 0
            while True:
                cursor, keys = self._client.scan(
                    cursor=cursor, match=pattern, count=100
                )
                if keys:
                    self._client.delete(*keys)
                if cursor == 0:
                    break
            _record_redis_metric("delete_pattern", "success")
        except Exception:
            logger.warning(
                "Redis delete_pattern failed for pattern=%s", pattern,
                exc_info=True,
            )
            _record_redis_metric("delete_pattern", "failure")

    # ------------------------------------------------------------------
    # JSON helpers
    # ------------------------------------------------------------------

    def get_json(self, key: str) -> Any | None:
        raw = self.get(key)
        if raw is None:
            return None
        try:
            return json.loads(raw)
        except (json.JSONDecodeError, TypeError):
            return None

    def set_json(self, key: str, value: Any, ttl: int | None = None) -> None:
        try:
            self.set(key, json.dumps(value, default=str), ttl=ttl)
        except (TypeError, ValueError):
            logger.warning(
                "Redis set_json serialization failed for key=%s",
                key, exc_info=True,
            )

    # ------------------------------------------------------------------
    # convenience: auth-info cache (token_version + status + role)
    # ------------------------------------------------------------------

    def get_user_auth(self, user_id: str) -> dict | None:
        """Return cached auth info for a user, or None on miss."""
        return self.get_json(KEY_USER_AUTH.format(id=user_id))

    def set_user_auth(self, user_id: str, info: dict) -> None:
        """Cache auth info (token_version, status, role) for TTL_TOKEN_VERSION."""
        self.set_json(
            KEY_USER_AUTH.format(id=user_id), info, ttl=TTL_TOKEN_VERSION,
        )

    def delete_user_auth(self, user_id: str) -> None:
        """Invalidate cached auth info (call when token_version changes)."""
        self.delete(KEY_USER_AUTH.format(id=user_id))
        self.delete(KEY_TOKEN_VERSION.format(id=user_id))

    # ------------------------------------------------------------------
    # convenience: unread notification count
    # ------------------------------------------------------------------

    def get_unread_count(self, user_id: str) -> int | None:
        val = self.get(KEY_UNREAD_COUNT.format(user_id=user_id))
        if val is None:
            return None
        try:
            return int(val)
        except (ValueError, TypeError):
            return None

    def set_unread_count(self, user_id: str, count: int) -> None:
        self.set(
            KEY_UNREAD_COUNT.format(user_id=user_id),
            str(count),
            ttl=TTL_UNREAD_COUNT,
        )

    def delete_unread_count(self, user_id: str) -> None:
        self.delete(KEY_UNREAD_COUNT.format(user_id=user_id))


# Module-level singleton — analogous to `settings` in config.py.
cache = CacheService()
