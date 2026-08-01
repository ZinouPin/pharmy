"""Unit tests for app.core.ai_key_pool (round-robin API-key pooling).

Covers:
- build_key_pool resolution: numbered keys, gaps, whitespace, dedupe,
  legacy single-key fallback, max-cap.
- KeyPool rotation: strict round-robin order, thread-safety, empty guard.
"""
import threading

import pytest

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
