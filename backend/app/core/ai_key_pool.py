"""Round-robin API-key pooling for AI providers (see AGENTS.md).

Ollama Cloud (and similar providers) rate-limit per API key. To scale
beyond a single key's quota, requests are spread across N keys in
round-robin order. Each ``validate()`` / ``detect()`` call picks the
next key in the pool via :class:`KeyPool`.

Two public helpers:

* :func:`build_key_pool` — resolves the active key list from env vars.
  Numbered keys (``AI_API_KEY_1``, ``AI_API_KEY_2``, ...) take
  precedence; the legacy single key (``AI_API_KEY``) is the fallback
  when no numbered key is set. Scanning stops at the first gap so
  adding a new key later is purely additive (``AI_API_KEY_4`` next to
  an existing ``AI_API_KEY_1..3``).

* :class:`KeyPool` — thread-safe round-robin iterator over the resolved
  list. In-process only: each uvicorn worker rotates independently
  (mirrors the ``RefreshRateLimiter`` pattern from AGENTS.md Phase 2).
  A worker restart resets the rotation index to 0, which is fine for
  round-robin scheduling.

Deliberately NO failure tracking (see AGENTS.md): keys cycle strictly
in order regardless of 429/401 responses. A failing key burns one slot
per rotation; the operator removes the key from the env to exclude it.
"""
from __future__ import annotations

import itertools
import os
import threading
from typing import Callable, Iterable

_MAX_KEYS = 50

_EnvReader = Callable[[str, str], str]


def build_key_pool(
    single_key: str,
    numbered_prefix: str,
    *,
    env_reader: _EnvReader = os.getenv,
) -> list[str]:
    """Resolve the active key pool from environment configuration.

    Args:
        single_key: the legacy single-key env value (e.g.
            ``settings.AI_API_KEY``). Used only as a fallback when no
            numbered key is configured.
        numbered_prefix: env prefix to scan for numbered keys (e.g.
            ``"AI_API_KEY"`` -> reads ``AI_API_KEY_1``, ``AI_API_KEY_2``,
            ... up to ``AI_API_KEY_50``).
        env_reader: env accessor, injectable for tests. Signature
            matches ``os.getenv``.

    Returns:
        Non-empty list of stripped, deduped, order-preserved keys.
        Falls back to ``[single_key]`` (if non-empty) when no numbered
        key is present. Empty list only when both sources are empty —
        the caller treats that as "AI disabled".
    """
    seen: dict[str, None] = {}
    for i in range(1, _MAX_KEYS + 1):
        raw = env_reader(f"{numbered_prefix}_{i}", "")
        value = raw.strip()
        if not value:
            # Stop at the first gap. This keeps adding new keys purely
            # additive: an operator can add AI_API_KEY_4 to an existing
            # AI_API_KEY_1..3 set without touching the earlier entries.
            if i > 1:
                break
            continue
        if value not in seen:
            seen[value] = None
    pool = list(seen.keys())
    if pool:
        return pool
    fallback = (single_key or "").strip()
    return [fallback] if fallback else []


class KeyPool:
    """Thread-safe round-robin iterator over a fixed list of API keys.

    The AI validation path runs on the FastAPI threadpool, so rotation
    must be safe against concurrent calls — ``next_key()`` is guarded
    by a lock. Each call returns the next key in the cycle, wrapping
    back to the first key after the last.
    """

    def __init__(self, keys: Iterable[str]) -> None:
        cleaned = [k.strip() for k in keys if k and k.strip()]
        if not cleaned:
            raise ValueError("KeyPool requires at least one non-empty key.")
        self._cycle = itertools.cycle(cleaned)
        self._lock = threading.Lock()

    def next_key(self) -> str:
        """Return the next key in the rotation."""
        with self._lock:
            return next(self._cycle)
