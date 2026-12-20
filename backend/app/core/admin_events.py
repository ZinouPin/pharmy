"""In-process pub/sub for the admin operations feed (F10 — Live Operations Feed).

Architectural choice
--------------------
The existing ``NotificationBus`` keys subscribers by ``user_id`` —
each user has their own asyncio.Queue. The admin feed is different:
every admin sees the SAME stream of events (a single channel, not
per-user). The bus is a tiny variant that maintains ONE list of
subscribers (no per-user keying) and broadcasts every published
event to every open connection.

Threading
---------
* ``publish()`` is called from synchronous SQLAlchemy session code
  inside a request handler. We bridge to the async event loop with
  ``asyncio.run_coroutine_threadsafe``, mirroring the existing
  ``NotificationBus`` pattern.
* The loop reference is captured via ``set_event_loop()`` from
  ``app.main``'s lifespan. If it isn't set (e.g. a unit test that
  doesn't run lifespan), ``publish()`` is a silent no-op — the DB
  write is the source of truth, and the admin will see the event on
  the next page load.

Backpressure
------------
Each subscriber has a bounded asyncio.Queue (default 32). If an
admin's tab is so slow that the queue fills, we drop the slowest
subscriber (same policy as ``NotificationBus``). Dropped
connections count as ``dropped_subscribers`` on the bus and a
``subscriber_dropped`` event is sent to that admin on the next
reconnect so they know they missed some events.
"""
from __future__ import annotations

import asyncio
import json
import logging
import threading
from dataclasses import dataclass, field
from typing import Any

logger = logging.getLogger(__name__)

# Default per-subscriber queue depth. 32 events cover ~30s of
# high-volume churn (a fan-out triggers one event per matching
# pharmacist; a quiet platform produces 0-1 per minute).
DEFAULT_QUEUE_MAX = 32


@dataclass(frozen=True)
class AdminEventEnvelope:
    """One event pushed through the admin feed.

    Mirrors the wire shape in :class:`AdminEvent` so the encoder
    can write the SSE frame directly. The ``type`` field is the SSE
    event name (frontend dispatches via
    ``addEventListener("admin_event", ...)``).
    """

    type: str
    payload: dict[str, Any] = field(default_factory=dict)


class _AdminSubscriber:
    """One EventSource connection waiting for admin events."""

    __slots__ = ("conn_id", "queue")

    def __init__(self, conn_id: str, maxsize: int = DEFAULT_QUEUE_MAX) -> None:
        self.conn_id = conn_id
        self.queue: asyncio.Queue[AdminEventEnvelope] = asyncio.Queue(maxsize=maxsize)

    def offer(self, event: AdminEventEnvelope) -> bool:
        try:
            self.queue.put_nowait(event)
        except asyncio.QueueFull:
            return False
        return True


class AdminEventBus:
    """Process-wide broadcast bus for admin operations feed events."""

    def __init__(self) -> None:
        self._subscribers: list[_AdminSubscriber] = []
        self._lock = threading.Lock()
        self._loop: asyncio.AbstractEventLoop | None = None
        self._conn_seq = 0
        self._conn_lock = threading.Lock()
        self.dropped_total = 0  # observability: total slow-subscriber drops

    def set_event_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def new_conn_id(self) -> str:
        with self._conn_lock:
            self._conn_seq += 1
            return f"admin-sse-{self._conn_seq}"

    def subscribe(self, conn_id: str, maxsize: int = DEFAULT_QUEUE_MAX) -> _AdminSubscriber:
        sub = _AdminSubscriber(conn_id, maxsize=maxsize)
        with self._lock:
            self._subscribers.append(sub)
        return sub

    def unsubscribe(self, sub: _AdminSubscriber) -> None:
        with self._lock:
            try:
                self._subscribers.remove(sub)
            except ValueError:
                return
        logger.debug("admin-event unsubscribe conn=%s", sub.conn_id)

    def subscriber_count(self) -> int:
        with self._lock:
            return len(self._subscribers)

    async def close_all(self) -> int:
        """Drain every admin subscriber (mirrors NotificationBus.close_all)."""
        with self._lock:
            snapshot = list(self._subscribers)
            self._subscribers.clear()
        sentinel = AdminEventEnvelope(type="shutdown", payload={})
        for sub in snapshot:
            try:
                sub.offer(sentinel)
            except Exception:  # noqa: BLE001
                logger.debug("admin-event drain: offer failed conn=%s", sub.conn_id)
        return len(snapshot)

    def publish(self, event: AdminEventEnvelope) -> int:
        """Broadcast an event to every subscriber. Returns delivered count.

        A publish to zero subscribers is a perfectly normal return
        value (no admin has the dashboard open). Drops from full
        queues are reported via ``dropped_total`` and the slow
        subscriber is unsubscribed so the next event doesn't waste
        another offer.
        """
        loop = self._loop
        if loop is None or loop.is_closed():
            return 0
        with self._lock:
            bucket = list(self._subscribers)
        if not bucket:
            return 0

        delivered = 0
        dropped: list[_AdminSubscriber] = []
        for sub in bucket:
            try:
                accepted = asyncio.run_coroutine_threadsafe(
                    _enqueue(sub, event), loop
                ).result(timeout=1.0)
            except Exception as exc:  # noqa: BLE001
                logger.warning(
                    "admin-event publish failed conn=%s: %s", sub.conn_id, exc,
                )
                continue
            if accepted:
                delivered += 1
            else:
                dropped.append(sub)
        for sub in dropped:
            self.unsubscribe(sub)
            self.dropped_total += 1
            logger.info(
                "admin-event subscriber dropped (queue full) conn=%s", sub.conn_id,
            )
        return delivered

    @staticmethod
    def encode_sse(event: AdminEventEnvelope) -> bytes:
        body = json.dumps(
            {"type": event.type, "payload": event.payload}, default=str
        )
        return f"event: {event.type}\ndata: {body}\n\n".encode("utf-8")


async def _enqueue(sub: _AdminSubscriber, event: AdminEventEnvelope) -> bool:
    return sub.offer(event)


# Singleton. Mirrors ``bus = NotificationBus()`` in notification_bus.py.
admin_bus = AdminEventBus()
