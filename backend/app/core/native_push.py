"""Native push delivery (Android FCM HTTP v1; Windows WNS stub).

Standard Web Push cannot play a site-provided sound while backgrounded
(WHATWG `NotificationOptions` has no `sound` member), so native apps get
their own push path: FCM for Android (custom sound via the app's
`NotificationChannel`, created in the native shell), WNS for Windows
(stubbed until Package SID/secret are configured — same pattern as the
SMS provider placeholder).

Pinned deps only (`pyjwt[crypto]` for the service-account JWT,
`httpx` for delivery). No new third-party package.

Security: the service-account JSON and WNS secret never leave the
server (file path / env only). Tokens are bearer-ish: used solely as
send targets, never logged beyond a truncated suffix.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Optional

logger = logging.getLogger(__name__)

#: Android channel the native shell creates with the bundled mp3
#: (`NotificationChannel.setSound()`). The server only names it.
ANDROID_CHANNEL_ID = "pharmy_alerts"

_FCM_SCOPE = "https://www.googleapis.com/auth/firebase.messaging"
_FCM_TOKEN_URL = "https://oauth2.googleapis.com/token"
_SEND_TIMEOUT_SECONDS = 10.0

_lock = threading.Lock()
_cached_access_token: Optional[str] = None
_cached_access_expiry: float = 0.0
_service_account: Optional[dict] = None


def native_push_enabled() -> bool:
    """True when an FCM service-account file is configured."""
    from app.core.config import settings

    return bool(settings.FCM_CREDENTIALS_FILE.strip())


def _load_service_account() -> Optional[dict]:
    global _service_account
    from app.core.config import settings

    path = settings.FCM_CREDENTIALS_FILE.strip()
    if not path:
        return None
    with _lock:
        if _service_account is not None:
            return _service_account
        try:
            with open(path, encoding="utf-8") as fh:
                _service_account = json.load(fh)
        except Exception as exc:  # noqa: BLE001 — best-effort, never raise
            logger.warning("native_push: cannot read FCM credentials file: %s", exc)
            return None
        return _service_account


def _access_token() -> Optional[str]:
    """Mint (and briefly cache) a Google OAuth2 access token (in-process)."""
    global _cached_access_token, _cached_access_expiry

    import httpx
    import jwt

    sa = _load_service_account()
    if sa is None:
        return None
    try:
        projectless = not sa.get("client_email") or not sa.get("private_key")
        if projectless:
            logger.warning("native_push: service account missing client_email/private_key")
            return None
    except Exception:  # noqa: BLE001
        return None

    now = time.time()
    with _lock:
        if _cached_access_token and now < _cached_access_expiry - 60:
            return _cached_access_token
    try:
        assertion = jwt.encode(
            {
                "iss": sa["client_email"],
                "scope": _FCM_SCOPE,
                "aud": _FCM_TOKEN_URL,
                "iat": int(now),
                "exp": int(now) + 3600,
            },
            sa["private_key"],
            algorithm="RS256",
        )
        with httpx.Client(timeout=_SEND_TIMEOUT_SECONDS) as client:
            resp = client.post(
                _FCM_TOKEN_URL,
                data={
                    "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                    "assertion": assertion,
                },
            )
        if resp.status_code != 200:
            logger.warning("native_push: OAuth2 token exchange failed status=%s", resp.status_code)
            return None
        body = resp.json()
        token = body.get("access_token")
        if not token:
            logger.warning("native_push: OAuth2 response has no access_token")
            return None
        with _lock:
            _cached_access_token = token
            _cached_access_expiry = now + int(body.get("expires_in", 3600))
        return token
    except Exception as exc:  # noqa: BLE001 — best-effort
        logger.warning("native_push: OAuth2 token minting failed: %s", exc)
        return None


def build_fcm_message(
    token: str,
    title: str,
    body: str,
    url: str,
    notification_id: str,
    type_: str,
) -> dict:
    """Build the FCM HTTP v1 message (notification + data + channel).

    The `notification` block makes backgrounded/killed apps show a system
    tray notification (channel sound applies). The `data` block carries
    the deep link for tap routing + foreground in-app handling. All data
    values must be strings (FCM requirement).
    """
    return {
        "message": {
            "token": token,
            "notification": {"title": title, "body": body},
            "data": {
                "id": str(notification_id),
                "type": str(type_),
                "url": url if url.startswith("/") else "/",
            },
            "android": {"notification": {"channel_id": ANDROID_CHANNEL_ID}},
        }
    }


def send_fcm(token: str, message: dict) -> str:
    """POST one FCM message. Returns 'sent' | 'expired' | 'failed'.

    'expired' (UNREGISTERED / invalid token) means the row should be
    deleted. Never raises, never logs secrets.
    """
    import httpx

    sa = _load_service_account()
    if sa is None or not sa.get("project_id"):
        return "failed"
    access = _access_token()
    if access is None:
        return "failed"
    endpoint = (
        f"https://fcm.googleapis.com/v1/projects/{sa['project_id']}/messages:send"
    )
    try:
        with httpx.Client(timeout=_SEND_TIMEOUT_SECONDS) as client:
            resp = client.post(
                endpoint,
                json=message,
                headers={"Authorization": f"Bearer {access}"},
            )
    except Exception as exc:  # noqa: BLE001 — network best-effort
        logger.warning(
            "native_push: FCM send failed token=...%s err=%s",
            token[-8:],
            type(exc).__name__,
        )
        return "failed"
    if 200 <= resp.status_code < 300:
        logger.info("native_push: FCM sent token=...%s", token[-8:])
        return "sent"
    # FCM error details: {"error": {"status": "NOT_FOUND"|"INVALID_ARGUMENT", ...}}.
    try:
        status = (resp.json().get("error") or {}).get("status", "")
    except Exception:  # noqa: BLE001
        status = ""
    if resp.status_code == 404 or status in ("NOT_FOUND", "INVALID_ARGUMENT", "UNREGISTERED"):
        logger.info(
            "native_push: FCM token dead token=...%s status=%s",
            token[-8:],
            resp.status_code,
        )
        return "expired"
    logger.warning(
        "native_push: FCM send failed token=...%s status=%s",
        token[-8:],
        resp.status_code,
    )
    return "failed"


def send_wns(_token: str, _payload: dict) -> str:
    """Windows native send — STUB until WNS credentials are configured.

    Mirrors the SmsProvider placeholder contract: loud log + a result the
    service treats as non-fatal. Wiring a real WNS sender means exchanging
    WNS_PACKAGE_SID/WNS_CLIENT_SECRET for an OAuth token and POSTing the
    toast XML to the channel URI; the device-token storage + fan-out shape
    already in place needs no change.
    """
    from app.core.config import settings

    if not settings.WNS_PACKAGE_SID.strip() or not settings.WNS_CLIENT_SECRET.strip():
        logger.warning("native_push: WNS not configured; windows pushes skipped")
        return "failed"
    logger.warning("native_push: WNS sender not implemented yet; windows pushes skipped")
    return "failed"
