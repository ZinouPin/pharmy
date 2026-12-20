import logging
import re

from sqlalchemy.orm import Session

from app.core import webpush
from app.repositories.push_subscription_repository import (
    PushSubscriptionRepository,
)

logger = logging.getLogger(__name__)


class WebPushService:
    """Fan-out of one notification to a user's browser push subscriptions.

    Best-effort by contract: failures (missing keys, encryption errors,
    network errors) are logged and swallowed so the caller's transaction is
    never affected. Expired endpoints (410/404 from the push service) are
    deleted best-effort post-commit via a nested savepoint.
    """

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = PushSubscriptionRepository(db)

    def push_to_user(
        self,
        user_id,
        notification_id: str,
        type_: str,
        title: str,
        message: str,
    ) -> int:
        """Send a Web Push to every subscription owned by ``user_id``.

        Returns the number of pushes accepted by the push service (2xx).
        """
        if not webpush.webpush_enabled():
            return 0
        try:
            subs = self.repo.list_for_user(str(user_id))
        except Exception as exc:  # noqa: BLE001 — never break the caller
            logger.warning("webpush: subscription lookup failed: %s", exc)
            return 0
        if not subs:
            return 0

        payload = {
            "id": str(notification_id),
            "type": type_,
            "title": title,
            "message": message,
            "url": _deep_link_for(_recipient_role(self.db, user_id), type_, message),
        }
        sent = 0
        for sub in subs:
            try:
                built = webpush.build_push_message(
                    sub.endpoint, sub.p256dh, sub.auth, payload
                )
            except Exception as exc:  # noqa: BLE001
                logger.warning("webpush: build failed: %s", exc)
                continue
            if built is None:
                continue
            body, headers = built
            try:
                outcome = webpush.send_push(sub.endpoint, body, headers)
            except Exception as exc:  # noqa: BLE001
                logger.warning("webpush: send raised: %s", exc)
                continue
            if outcome == "sent":
                sent += 1
            elif outcome == "expired":
                # Dead endpoint: remove it so future fan-outs stay cheap.
                # Savepoint-isolated + post-commit best-effort — a failure
                # here must not roll back the notification itself.
                try:
                    with self.db.begin_nested():
                        self.repo.delete_by_endpoint(sub.endpoint)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("webpush: expired-endpoint cleanup failed: %s", exc)
        try:
            self.db.commit()
        except Exception as exc:  # noqa: BLE001
            logger.warning("webpush: cleanup commit failed: %s", exc)
            try:
                self.db.rollback()
            except Exception:  # noqa: BLE001
                pass
        return sent


_UUID_RE = re.compile(
    r"\b([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\b",
    re.IGNORECASE,
)


def _recipient_role(db: Session, user_id) -> str:
    """Best-effort role lookup for deep-link routing. '' when unknown."""
    try:
        from app.models.user import User
        from app.repositories._uuidutil import to_uuid

        uid = to_uuid(user_id)
        if uid is None:
            return ""
        row = db.query(User).filter(User.id == uid).first()
        return str(getattr(row, "role", "") or "")
    except Exception:  # noqa: BLE001 — routing must never break delivery
        return ""


def _deep_link_for(role: str, type_: str, message: str) -> str:
    """Best-effort SPA deep link for a background push (SW `push` payload).

    Minimal mirror of the frontend's ``notificationTarget()``
    (``frontend/src/lib/notifications.ts``) — the foreground SSE path stays
    authoritative for exact routing; this only decides where a tapped
    *background* notification lands. Unknown combinations fall back to "/"
    (the SW + ``notificationclick`` handler sanitise to same-origin "/" ).
    """
    match = _UUID_RE.search(message or "")
    request_id = match.group(1) if match else None

    if type_ in (
        "response_received",
        "request_fulfilled",
        "request_expired",
        "acceptance_pending",
        "fulfillment_confirmed",
        "fulfillment_reversed",
        "acceptance_cancelled",
    ):
        if role == "patient":
            return f"/patient/request/{request_id}" if request_id else "/patient/requests"
        if role == "pharmacist":
            return (
                f"/pharmacist/request/{request_id}"
                if request_id
                else "/pharmacist/responses"
            )
        return "/"
    if type_ == "new_request":
        return "/pharmacist/feed" if role == "pharmacist" else "/"
    if type_ == "pharmacist_approved":
        return "/pharmacist/feed" if role == "pharmacist" else "/"
    if type_ == "pharmacist_rejected":
        return "/pharmacist/pending" if role == "pharmacist" else "/"
    if type_ in ("account_suspended", "account_reactivated"):
        if role == "patient":
            return "/patient/profile"
        if role == "pharmacist":
            return "/pharmacist/profile"
        return "/admin/settings"
    if type_ in (
        "manual_review_approved",
        "manual_review_rejected",
        "manual_review_expired",
        "compliance_review_approved",
        "compliance_review_rejected",
        "compliance_review_expired",
        "request_deleted_by_admin",
        "request_expired",
    ):
        return "/patient/requests" if role == "patient" else "/"
    return "/"
