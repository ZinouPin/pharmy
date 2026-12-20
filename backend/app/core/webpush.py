"""Web Push delivery (RFC 8291 aes128gcm + RFC 8292 VAPID).

Background notifications must reach the browser even when no Pharmy tab is
open. The foreground path (SSE + in-page ``Audio``) cannot do that: the page
may be hidden, frozen, or closed. The correct mechanism is Web Push:

    backend event -> push service -> browser push service (FCM) -> SW `push`
    event -> ``registration.showNotification()`` -> native OS notification.

This module implements the *sender* side with the dependencies the app
already pins (``pyjwt[crypto]`` for the VAPID JWT, ``cryptography`` for
ECDH/HKDF/AES-GCM, ``httpx`` for delivery). No new third-party package is
introduced.

Security:
  * The VAPID *private* key never leaves the server (read from settings,
    used only to sign the JWT). Only the public key is exposed via
    ``GET /push/vapid-key``.
  * Subscription ``p256dh``/``auth`` secrets are used solely as encryption
    inputs. Nothing secret is ever logged: logs carry at most the push
    origin host + HTTP status + a truncated endpoint suffix.
"""

from __future__ import annotations

import base64
import json
import logging
import os
import time
from typing import Optional
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

# One encrypted record per push (RFC 8291 §3.5). Payloads here are tiny
# (< 1 KB JSON), so a single 4 KiB record always suffices.
_RECORD_SIZE = 4096
_TAG_LEN = 16
_KEY_INFO_PREFIX = b"WebPush: info\x00"
_CEK_INFO = b"Content-Encoding: aes128gcm\x00"
_NONCE_INFO = b"Content-Encoding: nonce\x00"
_VAPID_EXPIRY_SECONDS = 12 * 3600
_SEND_TIMEOUT_SECONDS = 10.0
_PUSH_TTL_SECONDS = 24 * 3600


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def _b64url_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def webpush_enabled() -> bool:
    """True when VAPID keys are configured (env). Empty = disabled no-op."""
    from app.core.config import settings

    return bool(settings.VAPID_PUBLIC_KEY.strip()) and bool(
        settings.VAPID_PRIVATE_KEY.strip()
    )


def vapid_public_key() -> str:
    from app.core.config import settings

    return settings.VAPID_PUBLIC_KEY.strip()


def _vapid_jwt(audience: str) -> Optional[str]:
    """Sign the VAPID JWT for one push endpoint origin (RFC 8292 §2).

    Returns None when keys are missing/malformed (caller degrades to no-op).
    """
    from app.core.config import settings

    import jwt
    from cryptography.hazmat.primitives.asymmetric import ec

    try:
        private_raw = _b64url_decode(settings.VAPID_PRIVATE_KEY.strip())
        if len(private_raw) != 32:
            logger.warning("webpush: VAPID_PRIVATE_KEY has wrong length; skipping")
            return None
        private_key = ec.derive_private_key(
            int.from_bytes(private_raw, "big"), ec.SECP256R1()
        )
        now = int(time.time())
        token = jwt.encode(
            {
                "aud": audience,
                "exp": now + _VAPID_EXPIRY_SECONDS,
                "sub": settings.VAPID_SUBJECT.strip() or "mailto:admin@example.com",
            },
            private_key,
            algorithm="ES256",
            headers={"typ": "JWT"},
        )
        return token
    except Exception as exc:  # noqa: BLE001 — best-effort, never raise
        logger.warning("webpush: VAPID JWT signing failed: %s", exc)
        return None


def _hkdf(salt: bytes, ikm: bytes, info: bytes, length: int) -> bytes:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF

    return HKDF(
        algorithm=hashes.SHA256(),
        length=length,
        salt=salt,
        info=info,
    ).derive(ikm)


def encrypt_payload(p256dh_b64: str, auth_b64: str, plaintext: bytes) -> tuple[bytes, bytes, bytes]:
    """Encrypt one push payload per RFC 8291 §3.4–§3.5 (aes128gcm).

    Returns ``(body, salt, ephemeral_pubkey)`` where ``body`` is the full
    request entity (86-byte header + ciphertext+tag) ready to POST.

    Raises ValueError on malformed subscription keys.
    """
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    try:
        client_pub_raw = _b64url_decode(p256dh_b64)
        auth_secret = _b64url_decode(auth_b64)
    except Exception as exc:
        raise ValueError(f"malformed subscription keys: {exc}") from exc
    if len(client_pub_raw) != 65 or client_pub_raw[0] != 0x04:
        raise ValueError("p256dh must be a 65-byte uncompressed P-256 point")
    if len(auth_secret) != 16:
        raise ValueError("auth secret must decode to 16 bytes")

    client_pub = ec.EllipticCurvePublicKey.from_encoded_point(
        ec.SECP256R1(), client_pub_raw
    )
    ephemeral_priv = ec.generate_private_key(ec.SECP256R1())
    ephemeral_pub_raw = ephemeral_priv.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    shared_secret = ephemeral_priv.exchange(ec.ECDH(), client_pub)

    # RFC 8291 §3.4: secret = HKDF(auth_secret, shared_secret, key_info, 32).
    key_info = _KEY_INFO_PREFIX + client_pub_raw + ephemeral_pub_raw
    secret = _hkdf(auth_secret, shared_secret, key_info, 32)

    salt = os.urandom(16)
    cek = _hkdf(salt, secret, _CEK_INFO, 16)
    nonce = _hkdf(salt, secret, _NONCE_INFO, 12)

    # RFC 8291 §3.5: single record padded to _RECORD_SIZE. Plaintext is
    # payload || 0x02 delimiter || zero pad; the delimiter lets the SW
    # strip padding after decryption.
    max_plaintext = _RECORD_SIZE - _TAG_LEN
    if len(plaintext) + 1 > max_plaintext:
        raise ValueError("payload too large for a single Web Push record")
    padded = plaintext + b"\x02" + b"\x00" * (max_plaintext - len(plaintext) - 1)
    ciphertext = AESGCM(cek).encrypt(nonce, padded, None)

    import struct

    header = salt + struct.pack("!L", _RECORD_SIZE) + bytes([len(ephemeral_pub_raw)]) + ephemeral_pub_raw
    return header + ciphertext, salt, ephemeral_pub_raw


def build_push_message(
    endpoint: str,
    p256dh: str,
    auth: str,
    payload: dict,
) -> Optional[tuple[bytes, dict[str, str]]]:
    """Build the (body, headers) for one encrypted push. None on key errors."""
    from app.core.config import settings

    try:
        raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    except Exception as exc:  # noqa: BLE001
        logger.warning("webpush: payload not JSON-serialisable: %s", exc)
        return None
    try:
        body, salt, ephemeral_pub = encrypt_payload(p256dh, auth, raw)
    except ValueError as exc:
        logger.warning("webpush: encryption failed: %s", exc)
        return None

    parsed = urlparse(endpoint)
    audience = f"{parsed.scheme}://{parsed.netloc}"
    token = _vapid_jwt(audience)
    if token is None:
        return None
    public_key = settings.VAPID_PUBLIC_KEY.strip()
    headers = {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        "Encryption": f"salt={_b64url_encode(salt)}",
        "Crypto-Key": (
            f"dh={_b64url_encode(ephemeral_pub)};"
            f"p256ecdsa={public_key}"
        ),
        "Authorization": f"vapid t={token}, k={public_key}",
        "TTL": str(_PUSH_TTL_SECONDS),
    }
    return body, headers


def send_push(endpoint: str, body: bytes, headers: dict[str, str]) -> str:
    """POST one encrypted push. Returns 'sent' | 'expired' | 'failed'.

    'expired' (410/404 from the push service) means the subscription is dead
    and the caller should delete the row. Never raises, never logs secrets.
    """
    import httpx

    try:
        with httpx.Client(timeout=_SEND_TIMEOUT_SECONDS) as client:
            resp = client.post(endpoint, content=body, headers=headers)
    except Exception as exc:  # noqa: BLE001 — network best-effort
        logger.warning(
            "webpush: send failed endpoint=...%s err=%s",
            endpoint[-8:],
            type(exc).__name__,
        )
        return "failed"
    if resp.status_code in (404, 410):
        logger.info(
            "webpush: subscription expired endpoint=...%s status=%s",
            endpoint[-8:],
            resp.status_code,
        )
        return "expired"
    if 200 <= resp.status_code < 300:
        logger.info(
            "webpush: push sent endpoint=...%s status=%s",
            endpoint[-8:],
            resp.status_code,
        )
        return "sent"
    logger.warning(
        "webpush: push send failed endpoint=...%s status=%s",
        endpoint[-8:],
        resp.status_code,
    )
    return "failed"
