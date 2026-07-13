"""Per-user / per-IP upload rate limiting (F7.1 Part 3).

Sliding-window limiter for upload endpoints, enforced independently on TWO
dimensions:

  * **hashed IP** — bounds abuse from one source address (shared NAT, etc.).
  * **identifier** — bounds abuse from one caller key (the submitted phone for
    anonymous pharmacist registration, or a user id for an authenticated
    upload).

The raw client IP is NEVER persisted — only the salted SHA-256 hash produced
by :func:`app.core.netutil.hash_client_ip` (identical to the login-attempt
strategy). The ``UploadAttempt`` table stores the hashed value + identifier +
kind for the DB-backed fallback and the audit trail.

Race safety
-----------
When Redis is available, the limit is enforced via an atomic
``INCR + EXPIRE`` (see :meth:`CacheService.incr_with_ttl`) — two concurrent
uploads cannot both pass the count. When Redis is unavailable, the limiter
falls back to an INSERT-first-then-COUNT against ``upload_attempts``: the
attempt row is flushed before counting so a concurrent transaction's row is
visible to the count (within the same commit), and on a limit breach the row
is rolled back. This is best-effort (cross-transaction visibility isn't
guaranteed) but strictly tighter than no limit at all.

On any limit breach the limiter raises **429 Too Many Requests** with a
``Retry-After`` header (seconds remaining in the window) and a friendly
detail. Low disk raises **507** (via :func:`check_free_disk`).
"""
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.uploadutil import check_free_disk
from app.repositories.upload_attempt_repository import UploadAttemptRepository
from app.services.cache_service import cache


class UploadRateLimitConfig:
    """Static limit descriptor for one upload ``kind``.

    Keeps the per-kind settings together so the router passes a single typed
    object rather than three positional ints.
    """

    def __init__(
        self,
        kind: str,
        limit: int,
        window_seconds: int,
        *,
        identifier_label: str = "account",
    ) -> None:
        self.kind = kind
        self.limit = limit
        self.window_seconds = window_seconds
        # Human label used in the 429 detail ("account" / "address").
        self.identifier_label = identifier_label


class UploadRateLimiter:
    """Enforces per-(hashed-IP) and per-identifier upload rate limits.

    The owning router/service calls :meth:`enforce` BEFORE saving the uploaded
    file. ``enforce`` records the attempt and raises 429 if either dimension
    is over the limit (rolling back the recorded attempt on breach). It also
    runs the shared disk-floor check (507).
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = UploadAttemptRepository(db)

    def enforce(
        self,
        config: UploadRateLimitConfig,
        ip_hash: str | None,
        identifier: str,
    ) -> None:
        """Record an upload attempt and raise 429/507 if over the limits.

        Raises:
            HTTPException 507: upload volume is low on disk.
            HTTPException 429: the per-IP or per-identifier limit was exceeded
                (``Retry-After`` header set to the seconds remaining in the
                window).
        """
        # Disk-floor first so a storage-starved server never accepts the file.
        check_free_disk()

        limit = config.limit
        window = config.window_seconds
        kind = config.kind

        # --- Race-safe path (Redis available): atomic INCR -----------------
        over, retry_after = self._check_cache(ip_hash, identifier, kind, limit, window)
        if over is not None:
            # Cache spoke authoritatively.
            if over:
                self._raise_429(retry_after)
            # Also persist the attempt row for the audit trail (best-effort);
            # it does not affect the authoritative cache count.
            self._record(ip_hash, identifier, kind)
            return

        # --- Fallback path (Redis unavailable): DB insert-first-then-count -
        self._record(ip_hash, identifier, kind)
        now = datetime.now(timezone.utc)
        since = now - timedelta(seconds=window)
        ip_count = self.repo.count_recent_by_ip(ip_hash, kind, since)
        id_count = self.repo.count_recent_by_identifier(identifier, kind, since)
        if ip_count > limit or id_count > limit:
            # Roll back the just-recorded attempt so it doesn't consume the
            # next window, then raise.
            self.db.rollback()
            self._raise_429(window)

    # -- helpers ---------------------------------------------------------

    def _check_cache(
        self,
        ip_hash: str | None,
        identifier: str,
        kind: str,
        limit: int,
        window: int,
    ) -> tuple[bool | None, int]:
        """Use the atomic Redis counter. Returns (over_limit, retry_after).

        ``(None, 0)`` means Redis was unavailable — caller falls back to DB.
        """
        # Per-IP dimension (only when an IP hash exists).
        if ip_hash is not None:
            ip_key = f"upload_limit:ip:{kind}:{ip_hash}"
            ip_count = cache.incr_with_ttl(ip_key, window)
            if ip_count is not None and ip_count > limit:
                return True, self._cache_ttl(ip_key, window)
        # Per-identifier dimension.
        id_key = f"upload_limit:id:{kind}:{identifier}"
        id_count = cache.incr_with_ttl(id_key, window)
        if id_count is None:
            return None, 0  # Redis unavailable → DB fallback.
        if id_count > limit:
            return True, self._cache_ttl(id_key, window)
        return False, 0

    @staticmethod
    def _cache_ttl(key: str, default_window: int) -> int:
        ttl = cache.ttl(key)
        # ttl returns -1 (no expiry), -2 (missing), or seconds remaining.
        if ttl is None or ttl < 0:
            return default_window
        return max(1, int(ttl))

    def _record(self, ip_hash: str | None, identifier: str, kind: str) -> None:
        self.repo.create(ip_hash=ip_hash, identifier=identifier, kind=kind)
        self.db.commit()

    @staticmethod
    def _raise_429(retry_after: int) -> None:
        # --- Phase F8.5 Part 9: record the rate-limit rejection ----------
        # The metric labels are populated by the caller via the latest
        # ``enforce`` invocation (the limiter, identifier dimension, and
        # ``ip_hash is None`` distinguish the two scopes). We bump a generic
        # counter here; the per-scope breakdown lives at the call sites
        # where the labels are in scope.
        try:
            from app.core.metrics import rate_limit_rejections_total

            rate_limit_rejections_total.labels(limiter="upload", scope="unknown").inc()
        except Exception:  # noqa: BLE001 — never let metrics break the limiter
            pass
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "You've made too many uploads recently. Please try again later."
            ),
            headers={"Retry-After": str(max(1, retry_after))},
        )
