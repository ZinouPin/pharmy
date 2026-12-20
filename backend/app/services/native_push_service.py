import logging

from app.core import native_push
from app.repositories.device_token_repository import DeviceTokenRepository
from app.services.webpush_service import _deep_link_for, _recipient_role

logger = logging.getLogger(__name__)


class NativePushService:
    """Fan-out of one notification to a user's native devices.

    Best-effort by contract (mirrors WebPushService): failures are
    logged and swallowed so the caller's transaction is never affected.
    Dead tokens reported by the provider are deleted via savepoint +
    post-commit best-effort.

    Dedup contract: the server fans out to EVERY registered destination
    (browser subscriptions + native tokens). Foreground suppression is
    each client's job — the SW skips visible tabs, the native shell
    renders in-app instead of system-tray when foregrounded. A backgrounded
    native app therefore gets exactly one system notification with the
    channel sound.
    """

    def __init__(self, db) -> None:
        self.db = db
        self.repo = DeviceTokenRepository(db)

    def push_to_user(
        self,
        user_id,
        notification_id: str,
        type_: str,
        title: str,
        message: str,
    ) -> int:
        if not native_push.native_push_enabled():
            return 0
        try:
            devices = self.repo.list_for_user(str(user_id))
        except Exception as exc:  # noqa: BLE001 — never break the caller
            logger.warning("native_push: device lookup failed: %s", exc)
            return 0
        if not devices:
            return 0

        url = _deep_link_for(_recipient_role(self.db, user_id), type_, message)
        sent = 0
        for dev in devices:
            try:
                if dev.platform == "android":
                    msg = native_push.build_fcm_message(
                        dev.token, title, message, url,
                        str(notification_id), type_,
                    )
                    outcome = native_push.send_fcm(dev.token, msg)
                elif dev.platform == "windows":
                    outcome = native_push.send_wns(
                        dev.token,
                        {"title": title, "body": message, "url": url},
                    )
                else:
                    logger.warning("native_push: unknown platform %r; skipping", dev.platform)
                    continue
            except Exception as exc:  # noqa: BLE001
                logger.warning("native_push: send raised: %s", exc)
                continue
            if outcome == "sent":
                sent += 1
            elif outcome == "expired":
                try:
                    with self.db.begin_nested():
                        self.repo.delete_by_token(dev.token)
                except Exception as exc:  # noqa: BLE001
                    logger.warning("native_push: dead-token cleanup failed: %s", exc)
        try:
            self.db.commit()
        except Exception as exc:  # noqa: BLE001
            logger.warning("native_push: cleanup commit failed: %s", exc)
            try:
                self.db.rollback()
            except Exception:  # noqa: BLE001
                pass
        return sent
