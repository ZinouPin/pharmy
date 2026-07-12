"""Notification provider abstraction (Phase F8.18).

The app currently only sends in-app notifications (rows in the
``notifications`` table, surfaced via the SSE stream). Future providers
(SMS, email, push) plug in via the :class:`NotificationProvider` interface
without changing any call site.

This module ships:

* :class:`InAppProvider` — the current behaviour, wraps
  ``NotificationService`` and writes to the DB.
* :class:`SmsProvider` — a placeholder; raises :class:`NotImplementedError`
  until a real provider is wired in. The interface is finalised now so
  the future call sites can use it.
* :class:`CompositeProvider` — fans out a single notification to multiple
  providers (e.g. in-app + SMS for a high-priority alert).
* :func:`get_providers` — the dependency-injection entry point. Returns
  the configured provider list. Reads ``NOTIFICATION_PROVIDERS`` from
  the environment (comma-separated, default ``"inapp"``).

Migrating to SMS later
======================
1. Implement :class:`SmsProvider` (or replace it with a Twilio-backed
   subclass). The interface contract is documented below.
2. Set ``NOTIFICATION_PROVIDERS=inapp,sms`` in the environment.
3. Provide the SMS provider's credentials (Twilio, etc.) via the
   :file:`.env.secrets` file (Phase F8.4).
4. Decide which notification kinds trigger SMS — that decision lives
   in the calling code, not in the provider, so it can be tuned per
   environment.

No application code is touched in steps 2-4.
"""
from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Iterable, List, Optional, Protocol, runtime_checkable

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
    """Outcome of a provider's delivery attempt."""
    delivered: bool
    provider: str
    detail: Optional[str] = None  # free-form; SMS might be a Twilio SID.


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
# In-app provider — the current behaviour, no change
# ---------------------------------------------------------------------------
class InAppProvider:
    """Persists the notification as a DB row.

    The actual write happens via ``NotificationService.notify_user``,
    which is the same path the app has always used. This provider is a
    thin wrapper that lives behind the interface.
    """
    name = "inapp"

    def supports(self, payload: NotificationPayload) -> bool:
        return bool(payload.recipient_id)

    def send(self, payload: NotificationPayload) -> NotificationResult:
        # Lazy import: NotificationService pulls in SQLAlchemy + models
        # which the test suite may not have initialised.
        try:
            from app.services.notification_service import NotificationService
            # The service is normally used as a per-request instance; the
            # notifier side-effect is encapsulated in notify_user which
            # does its own DB session. We delegate to it directly.
            NotificationService.notify_user(
                user_id=payload.recipient_id,
                kind=payload.kind,
                title=payload.title,
                body=payload.body,
                data=payload.data,
            )
            return NotificationResult(delivered=True, provider=self.name)
        except Exception as e:  # noqa: BLE001 - never propagate
            logger.exception("[notify] in-app delivery failed")
            return NotificationResult(delivered=False, provider=self.name, detail=str(e))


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
        return NotificationResult(
            delivered=delivered,
            provider=self.name,
            detail=",".join(f"{r.provider}={'ok' if r.delivered else 'fail'}" for r in results),
        )


# ---------------------------------------------------------------------------
# Dependency injection
# ---------------------------------------------------------------------------
def get_providers() -> NotificationProvider:
    """Return the configured notification provider (or composite of them).

    Reads ``NOTIFICATION_PROVIDERS`` (comma-separated) from the environment.
    Default is ``"inapp"`` — matching the current behaviour. To enable SMS
    later, set ``NOTIFICATION_PROVIDERS=inapp,sms``.
    """
    configured = os.environ.get("NOTIFICATION_PROVIDERS", "inapp").strip()
    names = [n.strip().lower() for n in configured.split(",") if n.strip()]

    providers: List[NotificationProvider] = []
    for n in names:
        if n == "inapp":
            providers.append(InAppProvider())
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
