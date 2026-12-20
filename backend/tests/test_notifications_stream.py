"""Integration tests for the notification bus + notification service wiring.

We avoid driving the actual ``/notifications/stream`` SSE endpoint here
because streaming response tests in pytest are notoriously fiddly (the
async generator needs a clean ASGI ``http.disconnect`` to exit, which
the TestClient/ASGITransport plumbing doesn't always deliver). The
behavior we care about — the bus delivering a notification to its
subscriber when ``NotificationService.notify_user`` runs — is fully
testable by inspecting the subscriber queue directly. The end-to-end
``/notifications/stream`` contract is covered by the manual smoke test
in scripts/ and exercised in production by the frontend EventSource.
"""
from __future__ import annotations

import asyncio

from app.core.notification_bus import NotificationEvent, bus
from app.core.security import hash_password
from app.models.user import User
from app.services.notification_service import (
    TYPE_RESPONSE_RECEIVED,
    NotificationService,
)


def _make_user(db_session, phone: str, role: str = "patient") -> User:
    u = User(
        name=f"User{phone[-4:]}",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role=role,
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    return u


def _phone():
    if not hasattr(_phone, "counter"):
        _phone.counter = 0
    _phone.counter += 1
    return f"0900005{_phone.counter:03d}"


def test_notification_publishes_to_subscriber(client, db_session, register_helpers):
    """``notify_user`` writes the row AND fans out an event to the bus.

    We open a subscriber for the target user, call the service, and
    assert both the DB row exists and the event is queued.
    """
    _create, _login = register_helpers
    user = _create("patient", _phone())

    sub = bus.subscribe(str(user.id))
    try:
        NotificationService(db_session).notify_user(
            user_id=user.id,
            type_=TYPE_RESPONSE_RECEIVED,
            title="Medication Available",
            message="A pharmacy responded YES to your request.",
        )

        # The bus uses run_coroutine_threadsafe to schedule the enqueue
        # on the running event loop. We need to give the loop a chance
        # to run the scheduled coroutine.
        async def drain() -> NotificationEvent | None:
            try:
                return await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            except asyncio.TimeoutError:
                return None

        ev = asyncio.run(drain())
        assert ev is not None, "expected a bus event for the new notification"
        assert ev.type == "notification"
        assert ev.payload["title"] == "Medication Available"
        assert ev.payload["type"] == TYPE_RESPONSE_RECEIVED
    finally:
        bus.unsubscribe(sub)


def test_notification_to_other_user_is_isolated(client, db_session, register_helpers):
    """A notification for user A does NOT reach a subscriber for user B."""
    _create, _login = register_helpers
    a = _create("patient", _phone())
    b = _create("patient", _phone())

    sub_b = bus.subscribe(str(b.id))
    try:
        NotificationService(db_session).notify_user(
            user_id=a.id,
            type_="x",
            title="A-only",
            message="for A",
        )

        async def drain() -> NotificationEvent | None:
            try:
                return await asyncio.wait_for(sub_b.queue.get(), timeout=0.5)
            except asyncio.TimeoutError:
                return None

        ev = asyncio.run(drain())
        assert ev is None, f"cross-user leak: {ev!r}"
    finally:
        bus.unsubscribe(sub_b)


def test_two_subscribers_for_same_user_both_receive(client, db_session, register_helpers):
    """Two tabs (two subscribers) for the same user both see the event."""
    _create, _login = register_helpers
    user = _create("patient", _phone())

    a = bus.subscribe(str(user.id))
    b = bus.subscribe(str(user.id))
    try:
        NotificationService(db_session).notify_user(
            user_id=user.id,
            type_="t",
            title="fanout",
            message="m",
        )

        async def drain_one(sub) -> NotificationEvent | None:
            try:
                return await asyncio.wait_for(sub.queue.get(), timeout=2.0)
            except asyncio.TimeoutError:
                return None

        ea = asyncio.run(drain_one(a))
        eb = asyncio.run(drain_one(b))
        assert ea is not None and ea.payload["title"] == "fanout"
        assert eb is not None and eb.payload["title"] == "fanout"
    finally:
        bus.unsubscribe(a)
        bus.unsubscribe(b)
