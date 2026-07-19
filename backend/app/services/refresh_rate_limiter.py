"""In-memory sliding-window rate limiter for /auth/refresh.

Keyed by hashed client IP. Uses a simple timestamp list per key pruned on every
check. Not shared across workers — sufficient for the refresh endpoint because
refresh token rotation is idempotent and the rate limit is a safety net, not a
hard security boundary. A worker restart resets the window.

Thread-safe via a per-instance lock (the app runs one worker per process, but
FastAPI's thread pool executor can invoke the sync handler concurrently).
"""

import time
import threading
from collections import defaultdict

from fastapi import HTTPException, status

from app.core.config import settings


class RefreshRateLimiter:
    _lock = threading.Lock()
    _windows: dict[str, list[float]] = defaultdict(list)

    @classmethod
    def check(cls, key: str) -> None:
        now = time.monotonic()
        limit = settings.REFRESH_RATE_LIMIT
        window = settings.REFRESH_RATE_WINDOW_SECONDS

        with cls._lock:
            timestamps = cls._windows[key]
            cutoff = now - window
            # Prune expired entries
            active = [t for t in timestamps if t > cutoff]
            if len(active) >= limit:
                try:
                    from app.core.metrics import rate_limit_rejections_total
                    rate_limit_rejections_total.labels(
                        limiter="refresh", scope="ip"
                    ).inc()
                except Exception:
                    pass
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many refresh attempts. Try again later.",
                    headers={"Retry-After": str(window)},
                )
            active.append(now)
            cls._windows[key] = active
