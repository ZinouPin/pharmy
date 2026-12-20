"""Native device-token tests (Android FCM / Windows WNS stub).

Covers the /devices registry (multi-device, upsert, ownership move,
validation, auth), the FCM message shape + OAuth2/token error paths
(HTTP mocked — no network), dead-token cleanup, the best-effort fan-out
contract, deep-link reuse, and user-deletion cascade.
"""
import json

import pytest


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0900002{counter['i']:03d}"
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


@pytest.fixture()
def fcm_creds(tmp_path, monkeypatch):
    """Point FCM_CREDENTIALS_FILE at a fake service-account JSON."""
    from app.core import config as _config
    from app.core import native_push as _np

    sa = {
        "type": "service_account",
        "project_id": "pharmy-test",
        "private_key_id": "kid",
        "private_key": "-----BEGIN PRIVATE KEY-----\nfake\n-----END PRIVATE KEY-----\n",
        "client_email": "test@pharmy-test.iam.gserviceaccount.com",
        "token_uri": "https://oauth2.googleapis.com/token",
    }
    p = tmp_path / "sa.json"
    p.write_text(json.dumps(sa), encoding="utf-8")
    monkeypatch.setattr(_config.settings, "FCM_CREDENTIALS_FILE", str(p))
    monkeypatch.setattr(_np, "_service_account", None)
    monkeypatch.setattr(_np, "_cached_access_token", None)
    monkeypatch.setattr(_np, "_cached_access_expiry", 0.0)
    return sa


# --- registry endpoints ---


def test_register_list_unregister_flow(client, db_session):
    create, login = _helpers(client, db_session)
    user = create("patient", "auto-a")
    h = login(user.phone)

    r = client.post(
        "/devices",
        json={"platform": "android", "token": "fcm-token-aaa", "app_version": "1.0"},
        headers=h,
    )
    assert r.status_code == 201, r.text
    assert r.json()["platform"] == "android"
    assert "token" not in r.json()  # tokens never echoed back

    r = client.post(
        "/devices",
        json={"platform": "windows", "token": "wns-uri-bbb"},
        headers=h,
    )
    assert r.status_code == 201, r.text
    # Two devices coexist — registering one never removes another.
    assert len(client.get("/devices", headers=h).json()) == 2

    r = client.request(
        "DELETE", "/devices", json={"token": "fcm-token-aaa"}, headers=h
    )
    assert r.status_code == 204, r.text
    assert len(client.get("/devices", headers=h).json()) == 1
    r = client.request(
        "DELETE", "/devices", json={"token": "fcm-token-aaa"}, headers=h
    )
    assert r.status_code == 404


def test_register_validates_platform(client, db_session):
    create, login = _helpers(client, db_session)
    user = create("patient", "auto-a")
    h = login(user.phone)
    r = client.post(
        "/devices",
        json={"platform": "browser", "token": "some-token-xyz"},
        headers=h,
    )
    assert r.status_code == 422  # browsers use /push/subscriptions instead


def test_register_idempotent_and_moves_between_users(client, db_session):
    create, login = _helpers(client, db_session)
    alice = create("patient", "auto-a")
    bob = create("patient", "auto-b")
    ha, hb = login(alice.phone), login(bob.phone)

    for _ in range(2):
        r = client.post(
            "/devices",
            json={"platform": "android", "token": "shared-token-1"},
            headers=ha,
        )
        assert r.status_code == 201, r.text
    assert len(client.get("/devices", headers=ha).json()) == 1

    r = client.post(
        "/devices",
        json={"platform": "android", "token": "shared-token-1"},
        headers=hb,
    )
    assert r.status_code == 201, r.text
    assert client.get("/devices", headers=ha).json() == []
    assert len(client.get("/devices", headers=hb).json()) == 1


def test_devices_require_auth(client):
    assert client.get("/devices").status_code in (401, 403)


def test_user_deletion_cascades_device_tokens(client, db_session):
    from app.models.device_token import DeviceToken

    create, login = _helpers(client, db_session)
    user = create("patient", "auto-a")
    h = login(user.phone)
    r = client.post(
        "/devices",
        json={"platform": "android", "token": "cascade-token-1"},
        headers=h,
    )
    assert r.status_code == 201, r.text
    db_session.delete(user)
    db_session.commit()
    assert (
        db_session.query(DeviceToken)
        .filter(DeviceToken.token == "cascade-token-1")
        .first()
        is None
    )


# --- FCM message shape + sender ---


def test_fcm_message_shape(fcm_creds):
    from app.core import native_push

    msg = native_push.build_fcm_message(
        "tok", "Title", "Body", "/patient/requests", "nid-1", "new_request"
    )
    inner = msg["message"]
    assert inner["token"] == "tok"
    assert inner["notification"] == {"title": "Title", "body": "Body"}
    assert inner["data"] == {"id": "nid-1", "type": "new_request", "url": "/patient/requests"}
    assert all(isinstance(v, str) for v in inner["data"].values())
    assert inner["android"]["notification"]["channel_id"] == "pharmy_alerts"


def test_fcm_message_sanitises_url(fcm_creds):
    from app.core import native_push

    msg = native_push.build_fcm_message(
        "tok", "T", "B", "https://evil.example/x", "n", "t"
    )
    assert msg["message"]["data"]["url"] == "/"


def test_send_fcm_disabled_without_config(monkeypatch):
    from app.core import config as _config
    from app.core import native_push

    monkeypatch.setattr(_config.settings, "FCM_CREDENTIALS_FILE", "")
    monkeypatch.setattr(native_push, "_service_account", None)
    assert native_push.native_push_enabled() is False
    assert native_push.send_fcm("tok", {}) == "failed"


class _FakeResp:
    def __init__(self, status_code, payload=None):
        self.status_code = status_code
        self._payload = payload or {}

    def json(self):
        return self._payload


class _FakeClient:
    responses: list = []

    def __init__(self, *a, **k):
        pass

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def post(self, *a, **k):
        return _FakeClient.responses.pop(0)


def test_send_fcm_success_and_expired_paths(fcm_creds, monkeypatch):
    import app.core.native_push as np

    monkeypatch.setattr(np, "_access_token", lambda: "ya29.fake")
    import httpx

    monkeypatch.setattr(httpx, "Client", _FakeClient)

    _FakeClient.responses = [_FakeResp(200, {"name": "projects/x/messages/1"})]
    assert np.send_fcm("tok", {"message": {}}) == "sent"

    _FakeClient.responses = [
        _FakeResp(404, {"error": {"status": "NOT_FOUND"}})
    ]
    assert np.send_fcm("tok", {"message": {}}) == "expired"

    _FakeClient.responses = [_FakeResp(500, {})]
    assert np.send_fcm("tok", {"message": {}}) == "failed"


def test_send_wns_stubbed(fcm_creds):
    from app.core import native_push

    # No WNS credentials in test env → skipped, never raises.
    assert native_push.send_wns("token", {}) == "failed"


# --- fan-out service ---


def test_native_push_to_user_sends_and_cleans_expired(
    client, db_session, fcm_creds, monkeypatch
):
    from app.core import native_push
    from app.models.device_token import DeviceToken
    from app.services.native_push_service import NativePushService

    create, login = _helpers(client, db_session)
    user = create("patient", "auto-a")
    h = login(user.phone)
    r = client.post(
        "/devices",
        json={"platform": "android", "token": "fanout-token-1"},
        headers=h,
    )
    assert r.status_code == 201, r.text

    monkeypatch.setattr(native_push, "send_fcm", lambda *a, **k: "sent")
    sent = NativePushService(db_session).push_to_user(
        str(user.id), "nid-1", "new_request", "Title", "Body"
    )
    assert sent == 1

    monkeypatch.setattr(native_push, "send_fcm", lambda *a, **k: "expired")
    sent = NativePushService(db_session).push_to_user(
        str(user.id), "nid-2", "new_request", "Title", "Body"
    )
    assert sent == 0
    assert (
        db_session.query(DeviceToken)
        .filter(DeviceToken.token == "fanout-token-1")
        .first()
        is None
    )


def test_notify_user_survives_native_push_failure(
    client, db_session, fcm_creds, monkeypatch
):
    from app.services.native_push_service import NativePushService
    from app.services.notification_service import NotificationService

    create, _login = _helpers(client, db_session)
    user = create("patient", "auto-a")

    def _boom(self, *a, **k):
        raise RuntimeError("native push exploded")

    monkeypatch.setattr(NativePushService, "push_to_user", _boom)
    notif = NotificationService(db_session).notify_user(
        str(user.id), "new_request", "Title", "Body"
    )
    assert notif is not None


def test_native_push_disabled_by_default(client, db_session):
    from app.services.native_push_service import NativePushService

    create, _login = _helpers(client, db_session)
    user = create("patient", "auto-a")
    assert (
        NativePushService(db_session).push_to_user(
            str(user.id), "nid", "new_request", "T", "B"
        )
        == 0
    )


def test_deep_link_reused_for_native():
    from app.services.webpush_service import _deep_link_for

    rid = "123e4567-e89b-12d3-a456-426614174000"
    assert _deep_link_for("patient", "response_received", f"Request {rid} ok") == (
        f"/patient/request/{rid}"
    )
    assert _deep_link_for("mystery", "weird", "x") == "/"
