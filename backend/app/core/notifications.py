"""Notification provider abstraction (Phase F8.18, refactored in F8.6 Part 2).

The app sends notifications through a provider chain. Each call goes:

    NotificationService.notify_user
        → get_providers(db, bus).send(payload)
            → InAppProvider.send   (writes the row, publishes SSE, invalidates cache)
            → SmsProvider.send     (no-op until a real provider is wired in)
            → …

The chain is configured by the ``NOTIFICATION_PROVIDERS`` environment
variable (comma-separated, default ``"inapp"``). To enable SMS, set
``NOTIFICATION_PROVIDERS=inapp,sms`` and provide the SMS provider's
credentials via :file:`.env.secrets` (Phase F8.4). The application code
is unchanged.

This module ships:

* :class:`InAppProvider` — writes a row to the ``notifications`` table
  (the current behaviour, no business-logic change), publishes the
  SSE event, and invalidates the unread-count cache. Holds a DB
  session + the SSE bus; both are constructor-injected by
  :func:`get_providers`.
* :class:`SmsProvider` — placeholder; refuses to send. The interface
  contract is finalised so the future implementation slots in
  without touching call sites.
* :class:`CompositeProvider` — fans out one payload to every provider
  whose ``supports`` returns True.
* :func:`get_providers` — the dependency-injection entry point. Reads
  ``NOTIFICATION_PROVIDERS`` from the environment and returns a
  composite (or single) provider, freshly built per request because
  the in-app provider needs a session.

No application code is touched by the addition of a new provider.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any, Iterable, List, Optional, Protocol, runtime_checkable

from app.core.config import settings

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Value object — what a provider receives
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class NotificationPayload:
    """A single notification, in a provider-agnostic form.

    Each provider decides which of the fields it consumes:

    * ``recipient_id`` — DB user id (in-app uses it; SMS uses
      ``recipient_phone``).
    * ``recipient_phone`` — E.164 or ``0XXXXXXXXX``; SMS uses it.
    * ``kind`` — application-defined tag (e.g. ``"request_created"``).
      Providers may use this to pick templates or skip the message
      entirely (e.g. an SMS provider may refuse to send
      ``"low_priority"``).
    * ``title`` + ``body`` — display text. Always provided.
    * ``data`` — extra structured data the provider may or may not use
      (e.g. a deep link for push, a transaction id for SMS dedup).
    """
    recipient_id: str
    kind: str
    title: str
    body: str
    recipient_phone: Optional[str] = None
    data: Optional[dict] = None


# ---------------------------------------------------------------------------
# Result object — what a provider returns
# ---------------------------------------------------------------------------
@dataclass(frozen=True)
class NotificationResult:
    """Outcome of a provider's delivery attempt.

    ``notification`` is set by the in-app provider to the freshly-
    created ORM row, so the calling :class:`NotificationService` can
    return it without a second DB round-trip. Other providers leave
    it ``None``.
    """
    delivered: bool
    provider: str
    detail: Optional[str] = None  # free-form; SMS might be a Twilio SID.
    notification: Any = None       # the in-app Notification ORM (or None)


# ---------------------------------------------------------------------------
# Interface
# ---------------------------------------------------------------------------
@runtime_checkable
class NotificationProvider(Protocol):
    """The single interface every notification provider implements."""

    @property
    def name(self) -> str:
        """Stable identifier used in logs + result objects."""
        ...

    def supports(self, payload: NotificationPayload) -> bool:
        """Return True iff this provider can deliver this payload.

        Allows skipping: e.g. an SMS provider may not have a phone
        number for a patient who opted out. The :class:`CompositeProvider`
        uses this to fan out to every applicable provider.
        """
        ...

    def send(self, payload: NotificationPayload) -> NotificationResult:
        """Deliver the payload. Must not raise; return a result object.

        Providers catch their own exceptions and return a result with
        ``delivered=False`` and a ``detail`` string. This is so a
        misbehaving SMS provider cannot take down the request that
        triggered the notification.
        """
        ...


# ---------------------------------------------------------------------------
# In-app provider — the current behaviour, fully self-contained
# ---------------------------------------------------------------------------
class InAppProvider:
    """Persists the notification as a DB row + pushes SSE + invalidates cache.

    The actual write happens here (not in
    :class:`app.services.notification_service.NotificationService`) so
    the service can stay a thin orchestrator that fans out via
    :func:`get_providers`. SSE publish + cache invalidation live here
    too — they are in-app delivery side effects; if the operator ever
    adds an SMS-only mode (``NOTIFICATION_PROVIDERS=sms``) the SMS
    provider would NOT need the SSE bus or the cache.

    The provider holds a DB session (per-request) and the process-
    level SSE bus. Both are injected by :func:`get_providers`.
    """
    name = "inapp"

    def __init__(self, db: Any, event_bus: Any = None) -> None:
        # ``db`` is a SQLAlchemy ``Session``; the type is left as Any so
        # tests can pass a mock without importing the heavy session
        # module at import time.
        self._db = db
        # The SSE event bus is a module-level singleton by default
        # (matches the pre-F8.6 behaviour). Tests inject a fresh bus
        # via the ``event_bus`` kwarg.
        from app.core.notification_bus import bus as default_bus

        self._event_bus = event_bus if event_bus is not None else default_bus

    def supports(self, payload: NotificationPayload) -> bool:
        return bool(payload.recipient_id)

    def send(self, payload: NotificationPayload) -> NotificationResult:
        # Local imports: the model + repo + timeutil modules are heavy
        # (SQLAlchemy, Pydantic) and pulling them at import time would
        # break lightweight uses of this module.
        from app.core.timeutil import utcnow
        from app.models.notification import Notification
        from app.repositories.notification_repository import (
            NotificationRepository,
        )
        from app.services.cache_service import cache

        try:
            # Coerce user_id to a real UUID before binding. The column
            # is ``Uuid(as_uuid=True)`` and on SQLite the dialect's
            # bind processor calls ``.hex`` on the bound value — a
            # ``str`` does not have that attribute, so we pre-convert.
            # This is the same coercion the pre-F8.6 service relied
            # on (the savepoint sat inside the service, not in a
            # nested provider, so SQLAlchemy's type adapter saw the
            # string in a slightly different code path).
            import uuid as _uuid

            user_uuid = _uuid.UUID(str(payload.recipient_id))
            target_json: str | None = None
            if payload.data is not None:
                import json as _json

                target_json = _json.dumps(payload.data, default=str)
            notification = Notification(
                user_id=user_uuid,
                type=payload.kind,
                title=payload.title,
                message=payload.body,
                data=target_json,
            )
            notification.created_at = utcnow()
            # The savepoint pattern from the pre-F8.6 service is kept
            # verbatim: a failure here rolls back to the savepoint and
            # does NOT poison the caller's transaction. The outer
            # caller (NotificationService.notify_user) is itself
            # best-effort, but the savepoint is the only thing that
            # prevents a notification failure from rolling back the
            # business operation that triggered it.
            with self._db.begin_nested():
                created = NotificationRepository(self._db).create(notification)
        except Exception as exc:  # noqa: BLE001 — best-effort, never raise
            logger.warning(
                "Failed to create notification (user=%s kind=%s): %s",
                payload.recipient_id,
                payload.kind,
                exc,
            )
            # Phase F9.1 Part 3: business metric — the in-app provider
            # failed to deliver. ``provider=inapp``, ``status=failed``.
            try:
                from app.core.metrics import notification_sent_total

                notification_sent_total.labels(
                    provider=self.name, status="failed"
                ).inc()
            except Exception:  # noqa: BLE001
                pass
            return NotificationResult(
                delivered=False, provider=self.name, detail=str(exc)
            )

        # Invalidate the cached unread count + publish SSE.
        try:
            cache.delete_unread_count(str(payload.recipient_id))
        except Exception:  # noqa: BLE001
            logger.exception("[notify] cache invalidation failed (non-fatal)")

        sse_payload: dict[str, Any] = {
            "id": str(created.id),
            "type": created.type,
            "title": created.title,
            "message": created.message,
            "is_read": bool(created.is_read),
            "created_at": created.created_at.isoformat()
            if created.created_at
            else None,
        }
        # Entity targeting for precise client invalidation (e.g.
        # {"request_id": ...}). Parsed defensively — a corrupt stored
        # string degrades to "untargeted", never breaks delivery.
        if created.data:
            try:
                import json as _json

                parsed = _json.loads(created.data)
                if isinstance(parsed, dict):
                    sse_payload["data"] = parsed
            except Exception:  # noqa: BLE001
                pass
        try:
            from app.core.notification_bus import NotificationEvent

            self._event_bus.publish(
                str(payload.recipient_id),
                NotificationEvent(type="notification", payload=sse_payload),
            )
            # Phase F9.1 Part 3: SSE publish OK — record a success.
            try:
                from app.core.metrics import notification_sent_total

                notification_sent_total.labels(
                    provider=self.name, status="success"
                ).inc()
            except Exception:  # noqa: BLE001
                pass
        except Exception as exc:  # noqa: BLE001 — best-effort
            logger.warning(
                "SSE publish failed for user=%s: %s",
                payload.recipient_id,
                exc,
            )
            # Phase F9.1 Part 3: DB write OK but SSE publish failed.
            # This is the "delivered but the live channel is broken"
            # case — the notification is still on disk, the next poll
            # will see it, but the realtime push is gone.
            try:
                from app.core.metrics import notification_sent_total

                notification_sent_total.labels(
                    provider=self.name, status="failed"
                ).inc()
            except Exception:  # noqa: BLE001
                pass

        # Background delivery (Web Push): the SSE publish above only reaches
        # open tabs. A browser with no Pharmy page alive (minimised,
        # backgrounded, or closed tab) still receives this notification via
        # its push service -> SW `push` event -> native OS toast with the
        # system sound. Best-effort: failures never affect the in-app row.
        # The SW skips showing the push when a Pharmy tab is visibly open
        # (dedup — the foreground SSE path already toasted + beeped).
        try:
            from app.services.webpush_service import WebPushService

            WebPushService(self._db).push_to_user(
                str(payload.recipient_id),
                str(created.id),
                created.type,
                created.title,
                created.message,
            )
        except Exception as exc:  # noqa: BLE001 — best-effort
            logger.warning("Web Push fan-out failed: %s", exc)

        # Native fan-out (Android FCM / Windows WNS): the server delivers
        # to EVERY registered destination; foreground suppression is each
        # client's job (SW visible-tab skip; native shell in-app render).
        # Best-effort: failures never affect the in-app row.
        try:
            from app.services.native_push_service import NativePushService

            NativePushService(self._db).push_to_user(
                str(payload.recipient_id),
                str(created.id),
                created.type,
                created.title,
                created.message,
            )
        except Exception as exc:  # noqa: BLE001 — best-effort
            logger.warning("Native push fan-out failed: %s", exc)

        return NotificationResult(
            delivered=True, provider=self.name, notification=created
        )


# ---------------------------------------------------------------------------
# SMS provider — placeholder
# ---------------------------------------------------------------------------
class SmsProvider:
    """SMS provider stub. NOT IMPLEMENTED.

    The interface contract is defined here so the future implementation
    slot is obvious. When wiring a real provider (Twilio, Vonage,
    Algeria's Ooredoo/Mobilis/Djezzy gateways, etc.):

    1. Add the provider's SDK to requirements.txt.
    2. Replace the body of :meth:`send` with the real call.
    3. Add the provider's credentials to .env.secrets (Phase F8.4).
    4. Add the provider's name to ``NOTIFICATION_PROVIDERS``.

    The interface itself (this file) should not need to change.
    """
    name = "sms"

    def supports(self, payload: NotificationPayload) -> bool:
        # We require a phone number to deliver via SMS.
        return bool(payload.recipient_phone)

    def send(self, payload: NotificationPayload) -> NotificationResult:
        # Future: implement with a real SMS SDK. For now, refuse to
        # silently swallow messages — log loudly and return failure.
        logger.warning(
            "[notify] SmsProvider is a placeholder; refusing to send %r to %r",
            payload.kind,
            payload.recipient_phone,
        )
        # Phase F9.1 Part 3: business metric — SMS provider always
        # reports failure today. When a real provider is wired in,
        # it should report ``status="success"`` instead.
        try:
            from app.core.metrics import notification_sent_total

            notification_sent_total.labels(
                provider=self.name, status="failed"
            ).inc()
        except Exception:  # noqa: BLE001
            pass
        return NotificationResult(
            delivered=False,
            provider=self.name,
            detail="SmsProvider is not implemented",
        )


# ---------------------------------------------------------------------------
# Composite — fans out to multiple providers
# ---------------------------------------------------------------------------
class CompositeProvider:
    """Dispatches one payload to every provider whose ``supports`` returns True."""
    name = "composite"

    def __init__(self, providers: Iterable[NotificationProvider]) -> None:
        self._providers = list(providers)

    def supports(self, payload: NotificationPayload) -> bool:
        return any(p.supports(payload) for p in self._providers)

    def send(self, payload: NotificationPayload) -> NotificationResult:
        results: List[NotificationResult] = []
        for p in self._providers:
            if not p.supports(payload):
                continue
            try:
                results.append(p.send(payload))
            except Exception as e:  # noqa: BLE001 - contract says we never raise
                logger.exception("[notify] provider %s raised", p.name)
                results.append(NotificationResult(delivered=False, provider=p.name, detail=str(e)))
        # Delivery is "successful" if any provider delivered. SMS-only flows
        # can check the result list directly if they need stricter semantics.
        delivered = any(r.delivered for r in results)
        # The composite's ``notification`` field passes through the
        # first in-app success so callers can still receive the ORM
        # without a second round-trip.
        inapp_notification = next(
            (r.notification for r in results if r.notification is not None),
            None,
        )
        return NotificationResult(
            delivered=delivered,
            provider=self.name,
            notification=inapp_notification,
            detail=",".join(f"{r.provider}={'ok' if r.delivered else 'fail'}" for r in results),
        )


# ---------------------------------------------------------------------------
# Dependency injection
# ---------------------------------------------------------------------------
def get_providers(db: Any, event_bus: Any = None) -> NotificationProvider:
    """Return the configured notification provider (or composite of them).

    ``db`` is a SQLAlchemy ``Session`` used by :class:`InAppProvider` to
    persist the row. ``event_bus`` defaults to the process singleton;
    tests inject a fresh one. The provider is constructed per request
    (the in-app provider is not safe to share across sessions).

    Reads ``NOTIFICATION_PROVIDERS`` (comma-separated) from the
    environment. Default is ``"inapp"`` — matching the pre-F8.6
    behaviour. To enable SMS later, set
    ``NOTIFICATION_PROVIDERS=inapp,sms``.
    """
    configured = os.environ.get("NOTIFICATION_PROVIDERS", "inapp").strip()
    names = [n.strip().lower() for n in configured.split(",") if n.strip()]

    providers: List[NotificationProvider] = []
    for n in names:
        if n == "inapp":
            providers.append(InAppProvider(db=db, event_bus=event_bus))
        elif n == "sms":
            providers.append(SmsProvider())
        else:
            logger.warning("[notify] unknown provider name %r; skipping", n)

    if not providers:
        # Fail-closed: log + return a no-op provider so callers don't crash.
        logger.warning("[notify] no providers configured; notifications will be dropped")
        return _NoopProvider()

    if len(providers) == 1:
        return providers[0]
    return CompositeProvider(providers)


class _NoopProvider:
    name = "noop"

    def supports(self, payload: NotificationPayload) -> bool:
        return False

    def send(self, payload: NotificationPayload) -> NotificationResult:
        return NotificationResult(delivered=False, provider=self.name, detail="no providers configured")
