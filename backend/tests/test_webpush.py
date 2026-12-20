"""Web Push background-notification tests.

Covers the sender side of the Web Push path (RFC 8291 aes128gcm +
RFC 8292 VAPID): subscription CRUD, VAPID JWT validity, payload
encryption round-trip, fan-out + expired-endpoint cleanup, deep-link
routing, user-deletion cascade, and the best-effort contract (a push
failure must never break the in-app notification).
"""
import base64
import struct

import pytest

from app.core.webpush import _b64url_decode, _b64url_encode


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0900001{counter['i']:03d}"
        u = User(
            name=role.title(),
            phone=phone,
            password_hash=hash_password("SuperSecret1"),
            role=role,
            status=status,
            token_version=0,
        )
        db_session.add(u)
        db_session.commit()
        db_session.refresh(u)
        return u

    def _login(phone):
        r = client.post(
            "/auth/login", json={"phone": phone, "password": "SuperSecret1"}
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _create, _login


def _vapid_pair():
    """Generate a real P-256 VAPID pair, base64url-encoded (no padding)."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    priv = ec.generate_private_key(ec.SECP256R1())
    priv_raw = priv.private_numbers().private_value.to_bytes(32, "big")
    pub_raw = priv.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    return _b64url_encode(pub_raw), _b64url_encode(priv_raw)


def _client_keys():
    """Generate a browser-side (p256dh, auth) pair + the private key."""
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    import os

    priv = ec.generate_private_key(ec.SECP256R1())
    pub_raw = priv.public_key().public_bytes(
        serialization.Encoding.X962,
        serialization.PublicFormat.UncompressedPoint,
    )
    return priv, _b64url_encode(pub_raw), _b64url_encode(os.urandom(16))


@pytest.fixture()
def vapid_keys(monkeypatch):
    from app.core import config as _config

    pub, priv = _vapid_pair()
    monkeypatch.setattr(_config.settings, "VAPID_PUBLIC_KEY", pub)
    monkeypatch.setattr(_config.settings, "VAPID_PRIVATE_KEY", priv)
    monkeypatch.setattr(
        _config.settings, "VAPID_SUBJECT", "mailto:test@example.com"
    )
    return pub, priv


# --- subscription endpoints ---


def test_vapid_key_endpoint_returns_public_key(client, vapid_keys):
    pub, _priv = vapid_keys
    r = client.get("/push/vapid-key")
    assert r.status_code == 200, r.text
    assert r.json()["public_key"] == pub


def test_vapid_key_503_when_unconfigured(client):
    r = client.get("/push/vapid-key")
    assert r.status_code == 503


def test_subscribe_happy_path_and_validation(client, db_session, vapid_keys):
    create, login = _helpers(client, db_session)
    _priv, p256dh, auth = _client_keys()
    user = create("patient", "auto-a")
    headers = login(user.phone)

    good = {
        "endpoint": "https://fcm.googleapis.com/fcm/send/e2e-test-1",
        "keys": {"p256dh": p256dh, "auth": auth},
    }
    r = client.post("/push/subscriptions", json=good, headers=headers)
    assert r.status_code == 201, r.text
    assert r.json()["endpoint"] == good["endpoint"]

    # Non-https endpoints are rejected (browsers only emit https: push URLs).
    bad = {
        "endpoint": "http://evil.example/sub",
        "keys": {"p256dh": p256dh, "auth": auth},
    }
    r = client.post("/push/subscriptions", json=bad, headers=headers)
    assert r.status_code == 422

    # Listing shows the one row (keys are never returned).
    r = client.get("/push/subscriptions", headers=headers)
    assert r.status_code == 200, r.text
    rows = r.json()
    assert len(rows) == 1
    assert rows[0]["endpoint"] == good["endpoint"]
    assert "p256dh" not in rows[0] and "auth" not in rows[0]


def test_subscribe_idempotent_and_moves_between_users(
    client, db_session, vapid_keys
):
    create, login = _helpers(client, db_session)
    _priv, p256dh, auth = _client_keys()
    alice = create("patient", "auto-a")
    bob = create("patient", "auto-b")
    ha, hb = login(alice.phone), login(bob.phone)
    endpoint = "https://fcm.googleapis.com/fcm/send/e2e-test-2"

    r = client.post(
        "/push/subscriptions",
        json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        headers=ha,
    )
    assert r.status_code == 201, r.text
    # Same endpoint again → upsert, still one row for alice.
    r = client.post(
        "/push/subscriptions",
        json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        headers=ha,
    )
    assert r.status_code == 201, r.text
    assert len(client.get("/push/subscriptions", headers=ha).json()) == 1

    # Same browser endpoint claimed by bob → ownership moves to bob.
    r = client.post(
        "/push/subscriptions",
        json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        headers=hb,
    )
    assert r.status_code == 201, r.text
    assert client.get("/push/subscriptions", headers=ha).json() == []
    assert len(client.get("/push/subscriptions", headers=hb).json()) == 1


def test_unsubscribe_and_404(client, db_session, vapid_keys):
    create, login = _helpers(client, db_session)
    _priv, p256dh, auth = _client_keys()
    user = create("patient", "auto-a")
    headers = login(user.phone)
    endpoint = "https://fcm.googleapis.com/fcm/send/e2e-test-3"
    r = client.post(
        "/push/subscriptions",
        json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        headers=headers,
    )
    assert r.status_code == 201, r.text

    r = client.request(
        "DELETE", "/push/subscriptions", json={"endpoint": endpoint}, headers=headers
    )
    assert r.status_code == 204, r.text
    r = client.request(
        "DELETE", "/push/subscriptions", json={"endpoint": endpoint}, headers=headers
    )
    assert r.status_code == 404


def test_push_endpoints_require_auth_and_config(client):
    # No auth → 401/403 (not 503): auth runs before the config check.
    r = client.get("/push/subscriptions")
    assert r.status_code in (401, 403)
    # Unconfigured (no VAPID keys in this test) → 503 for authed callers
    # is covered by test_vapid_key_503_when_unconfigured.


def test_user_deletion_cascades_push_subscriptions(client, db_session, vapid_keys):
    from app.models.push_subscription import PushSubscription

    create, login = _helpers(client, db_session)
    _priv, p256dh, auth = _client_keys()
    user = create("patient", "auto-a")
    headers = login(user.phone)
    endpoint = "https://fcm.googleapis.com/fcm/send/e2e-test-4"
    r = client.post(
        "/push/subscriptions",
        json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        headers=headers,
    )
    assert r.status_code == 201, r.text

    db_session.delete(user)
    db_session.commit()
    assert (
        db_session.query(PushSubscription)
        .filter(PushSubscription.endpoint == endpoint)
        .first()
        is None
    )


# --- crypto: VAPID JWT + aes128gcm round-trip ---


def test_vapid_jwt_audience_and_signature(vapid_keys):
    from app.core import webpush

    pub, _priv = vapid_keys
    _cpriv, p256dh, auth = _client_keys()
    built = webpush.build_push_message(
        "https://fcm.googleapis.com/fake",
        p256dh,
        auth,
        {"id": "1", "type": "t", "title": "hi", "message": "yo", "url": "/"},
    )
    assert built is not None
    body, headers = built
    assert headers["Content-Encoding"] == "aes128gcm"
    assert "salt=" in headers["Encryption"]
    assert f"p256ecdsa={pub}" in headers["Crypto-Key"]
    assert len(body) > 86  # header + ciphertext

    import jwt
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    authz = headers["Authorization"]
    assert authz.startswith("vapid t=")
    token = authz.split("t=")[1].split(",")[0]
    pub_raw = _b64url_decode(pub)
    pubkey = ec.EllipticCurvePublicKey.from_encoded_point(
        ec.SECP256R1(), pub_raw
    )
    pem = pubkey.public_bytes(
        serialization.Encoding.PEM,
        serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    claims = jwt.decode(token, pem, algorithms=["ES256"], audience="https://fcm.googleapis.com")
    assert claims["sub"] == "mailto:test@example.com"


def test_encrypt_decrypt_roundtrip(vapid_keys):
    """Receiver-side decrypt of what encrypt_payload produced."""
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.hkdf import HKDF

    from app.core import webpush

    client_priv, p256dh, auth = _client_keys()
    plaintext = b'{"id":"abc","type":"new_request","title":"T","message":"M"}'
    body, salt, ephemeral_pub_raw = webpush.encrypt_payload(p256dh, auth, plaintext)

    # Header layout: salt(16) + rs(u32) + idlen(u8) + keyid(65).
    assert body[:16] == salt
    rs, idlen = struct.unpack("!LB", body[16:21])
    assert rs == 4096 and idlen == 65
    assert body[21:86] == ephemeral_pub_raw
    ciphertext = body[86:]

    # Receiver derivation (RFC 8291 §3.4, client perspective).
    client_pub_raw = _b64url_decode(p256dh)
    auth_secret = _b64url_decode(auth)
    shared = client_priv.exchange(
        ec.ECDH(),
        ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), ephemeral_pub_raw),
    )
    key_info = b"WebPush: info\x00" + client_pub_raw + ephemeral_pub_raw
    secret = HKDF(
        algorithm=hashes.SHA256(), length=32, salt=auth_secret, info=key_info
    ).derive(shared)
    cek = HKDF(
        algorithm=hashes.SHA256(),
        length=16,
        salt=salt,
        info=b"Content-Encoding: aes128gcm\x00",
    ).derive(secret)
    nonce = HKDF(
        algorithm=hashes.SHA256(),
        length=12,
        salt=salt,
        info=b"Content-Encoding: nonce\x00",
    ).derive(secret)
    padded = AESGCM(cek).decrypt(nonce, ciphertext, None)
    assert len(padded) == 4096 - 16
    assert padded[: len(plaintext)] == plaintext
    assert padded[len(plaintext)] == 0x02
    assert padded[len(plaintext) + 1 :] == b"\x00" * (len(padded) - len(plaintext) - 1)


def test_build_push_message_rejects_bad_keys(vapid_keys):
    from app.core import webpush

    assert (
        webpush.build_push_message(
            "https://push.example/x", "!!!", "!!!", {"a": 1}
        )
        is None
    )


# --- fan-out, cleanup, best-effort contract ---


def test_push_to_user_sends_and_cleans_expired(client, db_session, vapid_keys, monkeypatch):
    from app.core import webpush
    from app.models.push_subscription import PushSubscription
    from app.services.webpush_service import WebPushService

    create, login = _helpers(client, db_session)
    _priv, p256dh, auth = _client_keys()
    user = create("patient", "auto-a")
    headers = login(user.phone)
    endpoint = "https://fcm.googleapis.com/fcm/send/e2e-test-5"
    r = client.post(
        "/push/subscriptions",
        json={"endpoint": endpoint, "keys": {"p256dh": p256dh, "auth": auth}},
        headers=headers,
    )
    assert r.status_code == 201, r.text

    monkeypatch.setattr(webpush, "send_push", lambda *a, **k: "sent")
    sent = WebPushService(db_session).push_to_user(
        str(user.id), "nid-1", "new_request", "Title", "Body"
    )
    assert sent == 1

    monkeypatch.setattr(webpush, "send_push", lambda *a, **k: "expired")
    sent = WebPushService(db_session).push_to_user(
        str(user.id), "nid-2", "new_request", "Title", "Body"
    )
    assert sent == 0
    assert (
        db_session.query(PushSubscription)
        .filter(PushSubscription.endpoint == endpoint)
        .first()
        is None
    )


def test_notify_user_survives_push_failure(client, db_session, vapid_keys, monkeypatch):
    from app.services.notification_service import NotificationService
    from app.services.webpush_service import WebPushService

    create, _login = _helpers(client, db_session)
    user = create("patient", "auto-a")

    def _boom(self, *a, **k):
        raise RuntimeError("push exploded")

    monkeypatch.setattr(WebPushService, "push_to_user", _boom)
    notif = NotificationService(db_session).notify_user(
        str(user.id), "new_request", "Title", "Body"
    )
    assert notif is not None  # in-app row still written; push failure swallowed


def test_notify_user_works_when_webpush_disabled(client, db_session):
    from app.services.notification_service import NotificationService

    create, _login = _helpers(client, db_session)
    user = create("patient", "auto-a")
    notif = NotificationService(db_session).notify_user(
        str(user.id), "new_request", "Title", "Body"
    )
    assert notif is not None


# --- deep links ---


def test_deep_link_routing():
    from app.services.webpush_service import _deep_link_for

    rid = "123e4567-e89b-12d3-a456-426614174000"
    msg = f"Request {rid} got a response"
    assert _deep_link_for("patient", "response_received", msg) == f"/patient/request/{rid}"
    assert _deep_link_for("pharmacist", "response_received", msg) == (
        f"/pharmacist/request/{rid}"
    )
    assert _deep_link_for("pharmacist", "new_request", "hello") == "/pharmacist/feed"
    assert _deep_link_for("patient", "account_suspended", "x") == "/patient/profile"
    assert _deep_link_for("mystery", "weird_type", "x") == "/"
    # Malicious message content can never escape the SPA origin (SW re-checks).
    assert _deep_link_for("patient", "response_received", "no uuid here").startswith("/")
