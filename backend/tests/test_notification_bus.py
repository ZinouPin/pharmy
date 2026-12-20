"""Tests for the in-process notification bus (SSE pub/sub).

Covers the bus's basic semantics: subscribe/unsubscribe, multi-tab fan-out,
queue overflow drops, and graceful no-op when the loop isn't wired.

Threading note
--------------
The bus's production path is: HTTP request thread (sync) → publish() →
``asyncio.run_coroutine_threadsafe`` → event loop → enqueue. Tests would
deadlock if they called ``publish`` from the same thread that's already
busy running the loop (``future.result()`` blocks the loop). We side-step
that by using an in-test helper that calls ``publish`` either from a
worker thread (for the realistic path) or, in async tests, dispatches
directly to the running loop.
"""
from __future__ import annotations

import asyncio
import json
from concurrent.futures import ThreadPoolExecutor

from app.core.notification_bus import NotificationBus, NotificationEvent


def _run(coro):
    return asyncio.new_event_loop().run_until_complete(coro)


def _publish_from_worker(bus, user_id, event):
    """Mimic the request-handler thread calling publish() synchronously."""
    with ThreadPoolExecutor(max_workers=1) as ex:
        fut = ex.submit(bus.publish, user_id, event)
        return fut.result(timeout=2.0)


def _publish_in_loop(bus, event):
    """Call publish from the same thread as the loop (test-only fast path)."""
    return bus.publish(event.user_id if hasattr(event, "user_id") else "", event)


async def _publish_async(bus, user_id, event):
    """Schedule publish on the running loop without blocking it."""
    # asyncio.to_thread runs the callable on a worker thread — same as the
    # production path from the request handler.
    return await asyncio.to_thread(bus.publish, user_id, event)


def test_subscribe_and_receive_one_event() -> None:
    async def scenario() -> None:
        bus = NotificationBus()
        bus.set_event_loop(asyncio.get_running_loop())
        sub = bus.subscribe("user-1")
        try:
            delivered = await _publish_async(
                bus,
                "user-1",
                NotificationEvent(type="notification", payload={"k": "v"}),
            )
            assert delivered == 1
            event = await asyncio.wait_for(sub.queue.get(), timeout=1.0)
            assert event.type == "notification"
            assert event.payload == {"k": "v"}
        finally:
            bus.unsubscribe(sub)

    _run(scenario())


def test_publish_to_no_subscribers_is_noop() -> None:
    async def scenario() -> None:
        bus = NotificationBus()
        bus.set_event_loop(asyncio.get_running_loop())
        delivered = await _publish_async(
            bus, "ghost", NotificationEvent(type="x")
        )
        assert delivered == 0

    _run(scenario())


def test_publish_without_loop_is_noop() -> None:
    """No loop wired (e.g. unit test outside lifespan): publish is a no-op."""
    bus = NotificationBus()
    # Do NOT set the loop.
    sub = bus.subscribe("u")
    try:
        # No loop → publish returns 0 immediately without touching the queue.
        assert bus.publish("u", NotificationEvent(type="x")) == 0
        assert sub.queue.qsize() == 0
    finally:
        bus.unsubscribe(sub)


def test_two_tabs_for_same_user_both_receive() -> None:
    async def scenario() -> None:
        bus = NotificationBus()
        bus.set_event_loop(asyncio.get_running_loop())
        a = bus.subscribe("u")
        b = bus.subscribe("u")
        try:
            assert bus.subscriber_count("u") == 2
            await _publish_async(bus, "u", NotificationEvent(type="n"))
            e1 = await asyncio.wait_for(a.queue.get(), timeout=1.0)
            e2 = await asyncio.wait_for(b.queue.get(), timeout=1.0)
            assert e1.type == e2.type == "n"
        finally:
            bus.unsubscribe(a)
            bus.unsubscribe(b)
        assert bus.subscriber_count("u") == 0

    _run(scenario())


def test_unsubscribe_is_idempotent() -> None:
    bus = NotificationBus()
    sub = bus.subscribe("u")
    bus.unsubscribe(sub)
    bus.unsubscribe(sub)  # must not raise
    assert bus.subscriber_count("u") == 0


def test_queue_full_drops_subscriber() -> None:
    async def scenario() -> None:
        bus = NotificationBus()
        bus.set_event_loop(asyncio.get_running_loop())
        # Tiny queue so we can saturate it quickly.
        sub = bus.subscribe("u", maxsize=2)
        try:
            # Two events fit the queue.
            d1 = await _publish_async(bus, "u", NotificationEvent(type="x"))
            assert d1 == 1
            d2 = await _publish_async(bus, "u", NotificationEvent(type="x"))
            assert d2 == 1
            # Third event would overflow → subscriber gets dropped.
            d3 = await _publish_async(bus, "u", NotificationEvent(type="x"))
            assert d3 == 0
            assert bus.subscriber_count("u") == 0
        finally:
            # unsubscribe is now a no-op (already removed).
            bus.unsubscribe(sub)

    _run(scenario())


def test_encode_sse_frame_shape() -> None:
    frame = NotificationBus.encode_sse(
        NotificationEvent(type="notification", payload={"a": 1})
    )
    text = frame.decode("utf-8")
    lines = text.split("\n")
    assert lines[0] == "event: notification"
    assert lines[1].startswith("data: ")
    decoded = json.loads(lines[1].split("data: ", 1)[1])
    assert decoded == {"type": "notification", "payload": {"a": 1}}
    # Trailing blank line terminates the SSE frame.
    assert lines[-1] == ""


def test_subscriber_count_drives_per_user_cap() -> None:
    """subscriber_count is the primitive the per-user SSE connection cap
    (MAX_SSE_CONNECTIONS_PER_USER) gates on. Pin that it accurately reflects
    the number of open subscribers for a user across subscribe/unsubscribe,
    so the cap rejects the (N+1)th connection correctly.

    Regression guard for the F9.2 resource-exhaustion fix: a user opening
    unbounded tabs must be rejected once subscriber_count reaches the cap.
    """
    bus = NotificationBus()
    assert bus.subscriber_count("cap-user") == 0

    subs = [bus.subscribe("cap-user") for _ in range(5)]
    try:
        # Five open connections for this user.
        assert bus.subscriber_count("cap-user") == 5
        # A different user is unaffected.
        assert bus.subscriber_count("other-user") == 0
        # Closing one drops the count (the cap re-allows a new connection).
        bus.unsubscribe(subs[-1])
        assert bus.subscriber_count("cap-user") == 4
    finally:
        for s in subs:
            bus.unsubscribe(s)
    assert bus.subscriber_count("cap-user") == 0
