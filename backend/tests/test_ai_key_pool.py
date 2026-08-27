"""Unit tests for app.core.ai_key_pool (round-robin API-key pooling).

Covers:
- build_key_pool resolution: numbered keys, gaps, whitespace, dedupe,
  legacy single-key fallback, max-cap.
- KeyPool rotation: strict round-robin order, thread-safety, empty guard.
"""
import os
import threading

import pytest

from dotenv import load_dotenv

from app.core.ai_key_pool import KeyPool, build_key_pool


# --- build_key_pool --------------------------------------------------------


def test_build_empty_when_both_sources_empty():
    env = {}
    assert build_key_pool("", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d)) == []


def test_build_falls_back_to_single_key_when_no_numbered():
    env = {"AI_API_KEY": "legacy-key"}
    pool = build_key_pool("legacy-key", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert pool == ["legacy-key"]


def test_build_falls_back_to_single_key_when_numbered_empty():
    env = {"AI_API_KEY": "legacy-key", "AI_API_KEY_1": "", "AI_API_KEY_2": ""}
    pool = build_key_pool("legacy-key", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert pool == ["legacy-key"]


def test_build_numbered_keys_in_order():
    env = {"AI_API_KEY_1": "k1", "AI_API_KEY_2": "k2", "AI_API_KEY_3": "k3"}
    pool = build_key_pool("legacy", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert pool == ["k1", "k2", "k3"]


def test_build_numbered_ignores_legacy_single_key():
    env = {"AI_API_KEY": "legacy", "AI_API_KEY_1": "k1"}
    pool = build_key_pool("legacy", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert pool == ["k1"]


def test_build_stops_scanning_at_first_gap():
    env = {"AI_API_KEY_1": "k1", "AI_API_KEY_3": "k3"}
    pool = build_key_pool("", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    # Gap at _2 stops the scan; _3 must NOT be picked up.
    assert pool == ["k1"]


def test_build_dedupes_duplicate_keys_preserving_first():
    env = {"AI_API_KEY_1": "dup", "AI_API_KEY_2": "k2", "AI_API_KEY_3": "dup"}
    pool = build_key_pool("", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert pool == ["dup", "k2"]


def test_build_strips_whitespace():
    env = {"AI_API_KEY_1": "  k1  ", "AI_API_KEY_2": "\tk2\n"}
    pool = build_key_pool("", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert pool == ["k1", "k2"]


def test_build_respects_max_cap():
    env = {f"AI_API_KEY_{i}": f"k{i}" for i in range(1, 60)}
    pool = build_key_pool("", "AI_API_KEY", env_reader=lambda k, d: env.get(k, d))
    assert len(pool) == 50
    assert pool[0] == "k1"
    assert pool[-1] == "k50"


def test_build_uses_real_os_environ(monkeypatch):
    monkeypatch.setenv("AI_API_KEY_1", "env-k1")
    monkeypatch.setenv("AI_API_KEY_2", "env-k2")
    assert build_key_pool("", "AI_API_KEY") == ["env-k1", "env-k2"]
    monkeypatch.delenv("AI_API_KEY_1")
    monkeypatch.delenv("AI_API_KEY_2")


def test_build_numbered_keys_from_dotenv_file_visible_to_getenv(tmp_path, monkeypatch):
    """Regression: numbered keys that exist ONLY in a .env file must resolve.

    Pydantic-settings reads .env into the Settings object but NOT into
    os.environ, while build_key_pool scans os.getenv. config.py bridges the
    gap with load_dotenv(override=False). This pins that a dotenv file is a
    sufficient source — without the bridge the pool silently collapses to
    the single-key fallback.
    """
    # Clear any inherited real env so the dotenv file is the only source.
    for i in (1, 2, 3):
        monkeypatch.delenv(f"AI_API_KEY_{i}", raising=False)

    env_file = tmp_path / "keys.env"
    env_file.write_text(
        "AI_API_KEY_1=k1\nAI_API_KEY_2=k2\nAI_API_KEY_3=k3\n",
        encoding="utf-8",
    )
    load_dotenv(dotenv_path=env_file, override=False)
    assert build_key_pool("", "AI_API_KEY") == ["k1", "k2", "k3"]

    # The vars load_dotenv CREATED are not tracked by monkeypatch — clean them
    # up explicitly or they leak into the rest of the test process (the
    # provider-factory tests assert "no numbered keys in the environment" and
    # would see k1/k2/k3).
    for i in (1, 2, 3):
        monkeypatch.delenv(f"AI_API_KEY_{i}", raising=False)

    # Contrast: an env_reader that ignores os.environ sees nothing -> the
    # legacy single-key fallback. Demonstrates why the load_dotenv bridge
    # exists.
    assert build_key_pool("legacy", "AI_API_KEY", env_reader=lambda k, d: d) == [
        "legacy"
    ]


def test_settings_never_read_dotenv_under_test_env():
    """Regression: the test process must be hermetically sealed from .env.

    Settings must not use pydantic-settings' built-in env_file= loading
    (it fills Settings but not os.environ, which is what silently broke the
    numbered-key pools — and it leaked the dev REDIS_URL into tests, making
    the registration limiter share the live dev Redis: random 429s on
    /auth/register across test runs). conftest forces ENVIRONMENT=test and
    REDIS_URL="" before import; if a .env is ever loaded here, REDIS_URL
    would be the dev value 'redis://localhost:6379/0' and this fails.
    """
    from app.core import config as _config

    assert os.environ.get("ENVIRONMENT", "").strip().lower() == "test"
    assert _config.settings.REDIS_URL == ""


# --- KeyPool ----------------------------------------------------------------


def test_key_pool_rotates_strictly_in_order():
    pool = KeyPool(["a", "b", "c"])
    assert [pool.next_key() for _ in range(5)] == ["a", "b", "c", "a", "b"]


def test_key_pool_single_key_repeats():
    pool = KeyPool(["only"])
    assert [pool.next_key() for _ in range(3)] == ["only", "only", "only"]


def test_key_pool_raises_on_empty():
    with pytest.raises(ValueError):
        KeyPool([])
    with pytest.raises(ValueError):
        KeyPool(["  "])


def test_key_pool_filters_empty_entries():
    pool = KeyPool(["a", "", "b"])
    assert [pool.next_key() for _ in range(4)] == ["a", "b", "a", "b"]


def test_key_pool_is_thread_safe():
    pool = KeyPool(["a", "b"])
    results = []
    lock = threading.Lock()
    seen = set()

    def worker():
        for _ in range(1000):
            key = pool.next_key()
            with lock:
                seen.add(key)
                results.append(key)

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    # Every pick must be a valid pool member.
    assert seen == {"a", "b"}
    # Rotation must stay fair across threads: 8000 picks, 4000 per key.
    assert results.count("a") == 4000
    assert results.count("b") == 4000
