"""
In-process pub/sub for Server-Sent Events.

Each authenticated user can hold any number of active subscribers (one per
open tab's EventSource). When `NotificationService.notify_user()` writes
the row, it ALSO publishes a `NotificationEvent` to every queue registered
for that user_id. The SSE endpoint pulls from its queue and writes the
event onto the HTTP response as a `text/event-stream` frame.

Design notes
------------
*   In-process because we run a single FastAPI worker per pod. If we ever
    scale out, ONLY this module needs to change — swap the asyncio.Queue
    for a Redis Pub/Sub channel.
*   Each subscriber has its own bounded queue. If a client is so slow that
    the queue fills up, we drop that subscriber. That's safer than
    blocking the publisher: the publisher runs inside an HTTP request
    handler and one stuck connection must never wedge the mutation path.
*   The bus is keyed by user_id (string). A user with N open tabs gets N
    subscriber records, so all tabs receive every event.

Threading
---------
*   `publish()` is called from synchronous SQLAlchemy session code inside
    a request thread. We bridge to the async event loop with
    `asyncio.run_coroutine_threadsafe`, then `future.result()` to surface
    any delivery errors back to the publisher.
*   The loop reference is captured via `set_event_loop()` from
    `app.main`'s `lifespan`. If it isn't set yet (e.g. a unit test that
    doesn't run lifespan), publish() is a silent no-op — the DB write is
    the source of truth, and the next poll picks the change up.

Lifecycle
---------
*   Subscribe: SSE endpoint handler calls `subscribe(user_id)` exactly
    once per connection, and `unsubscribe()` in a `finally` block.
*   Shutdown: subscribers are evicted when their connection drops or when
    `unsubscribe()` is called. The loop is set to None on app shutdown so
    late publishers don't enqueue onto a closed loop.
"""
from __future__ import annotations

import asyncio
import json
import logging
import threading
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger(__name__)

# Default per-subscriber queue depth. 32 events covers a slow client for
# the duration of one HTTP request without unbounded memory growth.
DEFAULT_QUEUE_MAX = 32


@dataclass(frozen=True)
class NotificationEvent:
    """One event pushed through the SSE channel.

    `payload` is whatever the publisher decided to send. For notification
    events this is the NotificationRead-shaped dict (id, type, title,
    message, is_read, created_at). Free-form dict lets us add new event
    kinds (request_expired, etc.) without breaking existing subscribers.
    """

    type: str
    payload: dict[str, Any] = field(default_factory=dict)


class _Subscriber:
    """One EventSource connection waiting for events."""

    __slots__ = ("user_id", "queue")

    def __init__(self, user_id: str, maxsize: int = DEFAULT_QUEUE_MAX) -> None:
        self.user_id = user_id
        self.queue: asyncio.Queue[NotificationEvent] = asyncio.Queue(maxsize=maxsize)

    def offer(self, event: NotificationEvent) -> bool:
        """Enqueue, returning False if the queue is full."""
        try:
            self.queue.put_nowait(event)
        except asyncio.QueueFull:
            return False
        return True


class NotificationBus:
    """Process-wide registry of subscribers + sync→async publish bridge."""

    def __init__(self) -> None:
        self._subscribers: dict[str, list[_Subscriber]] = {}
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None

    # ---- loop wiring (called from FastAPI lifespan) ----

    def set_event_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        """Remember the loop we'll use to enqueue events from sync callers."""
        self._loop = loop

    # ---- subscribe / unsubscribe (async callers) ----

    def subscribe(
        self, user_id: str, maxsize: int = DEFAULT_QUEUE_MAX
    ) -> _Subscriber:
        """Register a new subscriber for `user_id` and return it.

        Caller MUST eventually call `unsubscribe(sub)` (typically in a
        `finally` block inside the SSE endpoint).

        `maxsize` is the bounded queue depth for this subscriber — exposed
        so tests can saturate the queue deterministically.
        """
        sub = _Subscriber(user_id, maxsize=maxsize)
        with self._lock:
            self._subscribers.setdefault(user_id, []).append(sub)
        logger.debug(
            "sse subscribe user=%s total=%d",
            user_id,
            len(self._subscribers[user_id]),
        )
        return sub

    def unsubscribe(self, sub: _Subscriber) -> None:
        """Remove a previously-registered subscriber. Idempotent."""
        with self._lock:
            bucket = self._subscribers.get(sub.user_id)
            if not bucket:
                return
            try:
                bucket.remove(sub)
            except ValueError:
                return
            if not bucket:
                self._subscribers.pop(sub.user_id, None)
        logger.debug("sse unsubscribe user=%s", sub.user_id)

    def subscriber_count(self, user_id: str) -> int:
        with self._lock:
            return len(self._subscribers.get(user_id, ()))

    # ---- shutdown (Phase F9 Part 4) ----

    async def close_all(self) -> int:
        """Drain every subscriber (Phase F9 Part 4).

        Called from the FastAPI lifespan shutdown. Pushes a sentinel
        event (``type="shutdown"``) into every subscriber's queue so
        the SSE handler can exit its loop cleanly. Returns the total
        number of subscribers that were drained.

        The sentinel event uses the existing ``NotificationEvent``
        type so the SSE handler doesn't need a new code path — it
        just receives the event, sees ``type == "shutdown"``, and
        breaks out of its read loop. Clients on the other side see a
        clean disconnect and reconnect on the next interval.
        """
        with self._lock:
            snapshot: list[tuple[str, _Subscriber]] = []
            for user_id, bucket in self._subscribers.items():
                for sub in bucket:
                    snapshot.append((user_id, sub))
            # Clear the registry so a late ``publish`` (which can
            # race with shutdown from a sync request thread) does
            # not enqueue to a dead subscriber.
            self._subscribers.clear()

        sentinel = NotificationEvent(type="shutdown", payload={})
        for user_id, sub in snapshot:
            try:
                sub.offer(sentinel)
            except Exception:  # noqa: BLE001
                logger.debug("sse drain: offer failed user=%s", user_id)
        return len(snapshot)

    # ---- publish (sync callers) ----

    def publish(self, user_id: str, event: NotificationEvent) -> int:
        """Enqueue an event to every subscriber for `user_id`.

        Returns the number of subscribers that accepted the event. Zero is
        a perfectly normal return value (the user has no open SSE tab —
        the next poll picks the change up).
        """
        loop = self._loop
        if loop is None or loop.is_closed():
            return 0
        with self._lock:
            bucket = list(self._subscribers.get(user_id, ()))
        if not bucket:
            return 0

        delivered = 0
        dropped: list[_Subscriber] = []
        for sub in bucket:
            try:
                accepted = asyncio.run_coroutine_threadsafe(
                    _enqueue(sub, event), loop
                ).result(timeout=1.0)
            except Exception as exc:  # noqa: BLE001
                logger.warning("sse publish failed user=%s: %s", user_id, exc)
                continue
            if accepted:
                delivered += 1
            else:
                dropped.append(sub)
        for sub in dropped:
            self.unsubscribe(sub)
            logger.info(
                "sse subscriber dropped (queue full) user=%s", sub.user_id
            )
        return delivered

    # ---- encoding helper ----

    @staticmethod
    def encode_sse(event: NotificationEvent) -> bytes:
        """Encode one event as a `text/event-stream` frame.

        Two lines per event:
          event: <type>\\n
          data: <json>\\n\\n
        The blank line terminates the frame. Browsers dispatch the named
        event to `addEventListener(type, ...)` and the generic `message`
        event to plain `onmessage` listeners.
        """
        body = json.dumps(
            {"type": event.type, "payload": event.payload}, default=str
        )
        return f"event: {event.type}\ndata: {body}\n\n".encode("utf-8")


async def _enqueue(sub: _Subscriber, event: NotificationEvent) -> bool:
    """Coroutine body: try to enqueue; return False if the queue is full."""
    return sub.offer(event)


# Singleton. Importing this module multiple times returns the same instance.
bus = NotificationBus()
