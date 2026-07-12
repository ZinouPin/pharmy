"""SSE auth-revalidation tests (F7.1 Part 1).

Covers:
  * ``revalidate_user_auth`` (the shared helper) — happy path + each failure
    branch (token_version bump, suspension, inactive patient, deleted user).
  * the ``_event_stream`` loop: emits ``auth_expired`` and terminates (with the
    subscription cleaned up) after a suspension / logout-all, while a normal
    connection keeps streaming.
  * non-overlap: two interval expirations while a revalidation is slow never
    run concurrently.
"""
from __future__ import annotations

import asyncio
import logging

import pytest

from app.api.deps import revalidate_user_auth
from app.core.notification_bus import NotificationEvent, bus
from app.core.security import hash_password
from app.models.user import User
from app.routers.notifications import _event_stream


def _make_user(db_session, phone, role="patient", status="active", token_version=0):
    u = User(
        name=f"U{phone[-4:]}",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role=role,
        status=status,
        token_version=token_version,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    return u


_PHONE_COUNTER = {"i": 0}


def _next_phone(prefix="0900006"):
    _PHONE_COUNTER["i"] += 1
    return f"{prefix}{_PHONE_COUNTER['i']:03d}"


# ---------------------------------------------------------------------------
# revalidate_user_auth (unit)
# ---------------------------------------------------------------------------


def test_revalidate_happy_path(db_session):
    # Avoid the auth cache so the DB path is exercised directly.
    from app.services.cache_service import cache

    cache.delete_user_auth("nonexistent-during-test")
    u = _make_user(db_session, _next_phone(), token_version=3)
    ok, reason = revalidate_user_auth(str(u.id), 3, db_session)
    assert ok is True
    assert reason == ""


def test_revalidate_token_version_mismatch(db_session):
    u = _make_user(db_session, _next_phone(), token_version=3)
    ok, reason = revalidate_user_auth(str(u.id), 2, db_session)
    assert ok is False
    assert reason == "token_version"


def test_revalidate_suspended_user(db_session):
    u = _make_user(db_session, _next_phone(), status="suspended", token_version=1)
    ok, reason = revalidate_user_auth(str(u.id), 1, db_session)
    assert ok is False
    assert reason == "suspended"


def test_revalidate_inactive_patient(db_session):
    u = _make_user(db_session, _next_phone(), status="pending", token_version=1)
    ok, reason = revalidate_user_auth(str(u.id), 1, db_session)
    assert ok is False
    assert reason == "inactive"


def test_revalidate_deleted_user(db_session):
    u = _make_user(db_session, _next_phone(), token_version=1)
    uid = str(u.id)
    db_session.delete(u)
    db_session.commit()
    ok, reason = revalidate_user_auth(uid, 1, db_session)
    assert ok is False
    assert reason == "deleted"


# ---------------------------------------------------------------------------
# _event_stream loop behaviour
# ---------------------------------------------------------------------------


class _FakeRequest:
    """Minimal stand-in for starlette.Request for the SSE loop."""

    def __init__(self) -> None:
        self._disconnected = False

    async def is_disconnected(self) -> bool:
        return self._disconnected


def _run(coro):
    """Run a coroutine on a fresh loop AND wire the bus to it, so bus.publish
    works within the test's own event loop."""
    loop = asyncio.new_event_loop()
    asyncio.set_event_loop(loop)
    bus.set_event_loop(loop)
    try:
        return loop.run_until_complete(coro)
    finally:
        bus.set_event_loop(None)  # type: ignore[arg-type]
        loop.close()


async def _collect_until_auth_expired(
    gen, max_frames: int = 20
) -> tuple[list[NotificationEvent], bool]:
    """Drive ``gen`` collecting NotificationEvents until it yields an
    ``auth_expired`` frame or exhausts. Returns (events, terminated_on_auth).

    Ignores SSE comment frames (``: keep-alive``). Closes the generator on
    early exit so its ``finally`` (unsubscribe) actually runs."""
    events: list[NotificationEvent] = []
    terminated = False
    try:
        for _ in range(max_frames):
            try:
                frame = await gen.__anext__()
            except StopAsyncIteration:
                break
            first_line = frame.split(b"\n", 1)[0].decode()
            # Skip SSE comment frames (start with ':') — they're keep-alives.
            if first_line.startswith(":"):
                continue
            etype = (
                first_line.split(":", 1)[1].strip() if ":" in first_line else ""
            )
            if etype == "auth_expired":
                terminated = True
                break
            if etype and etype != "connected":
                events.append(NotificationEvent(type=etype, payload={}))
    finally:
        # Ensure the generator's finally block (bus.unsubscribe) runs even on
        # early break. On a natural StopAsyncIteration the gen is already done.
        try:
            await gen.aclose()
        except Exception:
            pass
    return events, terminated


def _patch_revalidate_to(monkeypatch, verdict):
    """Patch the (sync) revalidation used inside _event_stream to a controlled
    result. ``_revalidate`` runs in a worker thread via ``asyncio.to_thread``,
    so the fake must be a plain (non-async) function."""
    from app.routers import notifications as _n

    def fake(session_factory, user_id, token_ver):
        return verdict

    monkeypatch.setattr(_n, "_revalidate", fake)


def test_stream_emits_auth_expired_and_cleans_up_after_suspension(
    db_session, monkeypatch
):
    """When revalidation reports a suspension the stream emits auth_expired,
    terminates, and unsubscribes from the bus (no zombie connection)."""
    # Make the keep-alive + revalidation intervals tiny so the test is fast.
    monkeypatch.setattr(
        "app.routers.notifications.SSE_KEEPALIVE_SECONDS", 0.01
    )
    # Patch settings.SSE_REVALIDATE_INTERVAL_SECONDS to 0 so the first
    # keep-alive triggers a revalidation.
    from app.core.config import settings

    monkeypatch.setattr(settings, "SSE_REVALIDATE_INTERVAL_SECONDS", 0)
    _patch_revalidate_to(monkeypatch, (False, "suspended"))

    user_id = "sse-suspend-test"

    async def scenario():
        gen = _event_stream(user_id, 1, _FakeRequest(), lambda: db_session)
        events, terminated = await _collect_until_auth_expired(gen)
        return events, terminated

    # Disable logging noise from the expected auth_expired INFO line.
    logging.getLogger("app.routers.notifications").setLevel(logging.WARNING)
    events, terminated = _run(scenario())

    assert terminated is True
    assert events == []  # no notification frames before termination
    # Subscription must have been cleaned up by the finally block.
    assert bus._subscribers.get(user_id) in (None, [])


def test_stream_keeps_streaming_when_auth_still_valid(db_session, monkeypatch):
    """When revalidation reports OK the stream keeps running and does NOT
    emit auth_expired. We publish a notification after the first keep-alive and
    expect to receive it."""
    monkeypatch.setattr("app.routers.notifications.SSE_KEEPALIVE_SECONDS", 0.01)
    from app.core.config import settings

    monkeypatch.setattr(settings, "SSE_REVALIDATE_INTERVAL_SECONDS", 0)
    _patch_revalidate_to(monkeypatch, (True, ""))

    user_id = "sse-ok-test"

    async def scenario():
        gen = _event_stream(user_id, 1, _FakeRequest(), lambda: db_session)
        # Consume the `connected` frame, then one more frame (a keep-alive) so
        # the generator has run `bus.subscribe(...)` and is suspended inside
        # the `wait_for(sub.queue.get())` — only then is the subscription live
        # and ready to receive a queued event.
        await gen.__anext__()   # connected
        await gen.__anext__()   # keep-alive (subscribe + a wait_for timeout)
        subs = bus._subscribers.get(user_id)
        assert subs, "subscription not registered after connect"
        subs[0].queue.put_nowait(
            NotificationEvent(type="notification", payload={"x": 1})
        )
        received = []
        for _ in range(40):
            try:
                frame = await asyncio.wait_for(gen.__anext__(), timeout=1.0)
            except StopAsyncIteration:
                break
            line = frame.split(b"\n", 1)[0].decode()
            if line.startswith("event: notification"):
                received.append(True)
                break
        # Clean up the generator + subscription.
        await gen.aclose()
        return received

    received = _run(scenario())
    assert received == [True]
    assert bus._subscribers.get(user_id) in (None, [])


def test_revalidation_does_not_overlap(db_session, monkeypatch):
    """Two interval expirations while a revalidation is slow never run the
    check twice concurrently (the non-overlap guard skips the second)."""
    monkeypatch.setattr("app.routers.notifications.SSE_KEEPALIVE_SECONDS", 0.01)
    from app.core.config import settings

    monkeypatch.setattr(settings, "SSE_REVALIDATE_INTERVAL_SECONDS", 0)

    import threading as _threading

    lock = _threading.Lock()
    state = {"in_flight": 0, "max_in_flight": 0, "calls": 0}

    def slow_fake(session_factory, user_id, token_ver):
        with lock:
            state["calls"] += 1
            state["in_flight"] += 1
            state["max_in_flight"] = max(
                state["max_in_flight"], state["in_flight"]
            )
        import time

        time.sleep(0.05)  # slow: several keep-alives fire meanwhile
        with lock:
            state["in_flight"] -= 1
        return (True, "")

    from app.routers import notifications as _n

    monkeypatch.setattr(_n, "_revalidate", slow_fake)

    user_id = "sse-overlap-test"

    async def scenario():
        gen = _event_stream(user_id, 1, _FakeRequest(), lambda: db_session)
        # Drive the generator: consume frames (keep-alives) so the loop body
        # advances past each `yield`, firing revalidation ticks. While the
        # slow revalidation (0.05s) is in flight, several more keep-alive
        # timeouts elapse — the non-overlap guard must skip them.
        for _ in range(30):
            try:
                await asyncio.wait_for(gen.__anext__(), timeout=1.0)
            except StopAsyncIteration:
                break
        await gen.aclose()

    _run(scenario())
    # The slow revalidation was running while multiple keep-alive ticks fired,
    # but never more than one concurrent check.
    assert state["max_in_flight"] <= 1
    assert state["calls"] >= 1
