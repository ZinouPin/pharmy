"""Commit-before-notify ordering tests (patient realtime sync root cause).

Regression pin for the "notification arrives but the request page stays
stale" bug: every request-lifecycle mutation used to emit its SSE frame
BEFORE committing, so an event-driven client refetch deterministically
risked reading pre-commit rows and caching them as stale.

Each test wraps the test session's ``commit`` with a counter, resets it
immediately before the probed HTTP call, and records the counter inside
a ``notify_user`` probe. Every notification must observe >= 1 commit —
i.e. the business row is durable before its SSE frame can fire. If a
future refactor moves a notify back ahead of its commit, the counter
reads 0 and the test fails loudly. Fully deterministic (no threads,
no timing, no second session).

The probe also captures the ``data`` kwarg so the SSE-targeting
contract (``{"request_id": ...}``) is pinned alongside the ordering.
"""
import io
from unittest.mock import patch


def _png():
    return {"image": ("x.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200), "image/png")}


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        u = User(
            name=f"{role.title()}{counter['i']}",
            phone=f"0900010{counter['i']:03d}",
            password_hash=hash_password("SuperSecret1"),
            role=role,
            status=status,
            token_version=0,
        )
        db_session.add(u)
        db_session.commit()
        db_session.refresh(u)
        return u

    def _login(user):
        r = client.post(
            "/auth/login", json={"phone": user.phone, "password": "SuperSecret1"}
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _create, _login


def _patient_request(client, patient_headers):
    r = client.post(
        "/requests", headers=patient_headers, files=_png(), data={"wilaya_codes": ["19"]}
    )
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def _flow(client, db_session):
    """Patient + approved pharmacist + active request + YES response.

    Returns dict with users, headers, request id and response id.
    """
    create, login = _helpers(client, db_session)
    pat = create("patient")
    pharm = create("pharmacist")
    hp = login(pat)
    hh = login(pharm)
    rid = _patient_request(client, hp)
    resp_id = client.post(
        f"/requests/{rid}/responses", headers=hh, json={"response_status": "YES"}
    ).json()["id"]
    return {
        "patient": pat,
        "pharmacist": pharm,
        "hp": hp,
        "hh": hh,
        "rid": rid,
        "resp_id": resp_id,
    }


def _counted_session(db_session):
    """Wrap the test session's commit with a counter. Returns the state
    dict; reset ``state["count"] = 0`` immediately before the probed
    call so setup commits don't leak into the assertion."""
    state = {"count": 0}
    orig_commit = db_session.commit

    def counting_commit():
        state["count"] += 1
        return orig_commit()

    db_session.commit = counting_commit  # type: ignore[method-assign]
    return state


def _patched_notify(counter_state, calls):
    """notify_user replacement recording commits-observed + data kwarg."""
    from app.services.notification_service import NotificationService

    real_notify = NotificationService.notify_user

    def probe(notifier_self, user_id, type_, title, message, data=None):
        calls.append(
            {
                "type": type_,
                "commits_before": counter_state["count"],
                "data": data,
            }
        )
        return real_notify(
            notifier_self, user_id, type_, title, message, data=data
        )

    return probe


def _assert_ordered(calls, rid, *, count):
    assert len(calls) == count, calls
    assert all(c["commits_before"] >= 1 for c in calls), calls
    assert all(c["data"] == {"request_id": rid} for c in calls), calls


def test_respond_commits_before_notify(client, db_session):
    """The reported bug: response row must be durable when its SSE frame fires."""
    from app.services.notification_service import NotificationService

    create, login = _helpers(client, db_session)
    pat = create("patient")
    pharm = create("pharmacist")
    hp = login(pat)
    hh = login(pharm)
    rid = _patient_request(client, hp)

    counter_state = _counted_session(db_session)
    calls: list = []
    probe = _patched_notify(counter_state, calls)
    with patch.object(NotificationService, "notify_user", probe):
        counter_state["count"] = 0
        r = client.post(
            f"/requests/{rid}/responses", headers=hh, json={"response_status": "YES"}
        )
    assert r.status_code == 201, r.text
    _assert_ordered(calls, rid, count=1)


def test_accept_commits_before_notify(client, db_session):
    from app.services.notification_service import NotificationService

    f = _flow(client, db_session)
    counter_state = _counted_session(db_session)
    calls = []
    probe = _patched_notify(counter_state, calls)
    with patch.object(NotificationService, "notify_user", probe):
        counter_state["count"] = 0
        r = client.post(f"/responses/{f['resp_id']}/accept", headers=f["hp"])
    assert r.status_code == 200, r.text
    # Both parties notified; every frame must see the committed state.
    _assert_ordered(calls, f["rid"], count=2)


def test_confirm_commits_before_notify(client, db_session):
    from app.services.notification_service import NotificationService

    f = _flow(client, db_session)
    client.post(f"/responses/{f['resp_id']}/accept", headers=f["hp"])
    counter_state = _counted_session(db_session)
    calls = []
    probe = _patched_notify(counter_state, calls)
    with patch.object(NotificationService, "notify_user", probe):
        counter_state["count"] = 0
        r = client.post(f"/requests/{f['rid']}/confirm-fulfillment", headers=f["hh"])
    assert r.status_code == 200, r.text
    _assert_ordered(calls, f["rid"], count=2)


def test_undo_commits_before_notify(client, db_session):
    from app.services.notification_service import NotificationService

    f = _flow(client, db_session)
    client.post(f"/responses/{f['resp_id']}/accept", headers=f["hp"])
    client.post(f"/requests/{f['rid']}/confirm-fulfillment", headers=f["hh"])
    counter_state = _counted_session(db_session)
    calls = []
    probe = _patched_notify(counter_state, calls)
    with patch.object(NotificationService, "notify_user", probe):
        counter_state["count"] = 0
        r = client.post(f"/requests/{f['rid']}/undo-fulfillment", headers=f["hh"])
    assert r.status_code == 200, r.text
    _assert_ordered(calls, f["rid"], count=1)


def test_cancel_commits_before_notify(client, db_session):
    from app.services.notification_service import NotificationService

    f = _flow(client, db_session)
    client.post(f"/responses/{f['resp_id']}/accept", headers=f["hp"])
    counter_state = _counted_session(db_session)
    calls = []
    probe = _patched_notify(counter_state, calls)
    with patch.object(NotificationService, "notify_user", probe):
        counter_state["count"] = 0
        r = client.post(
            f"/responses/{f['resp_id']}/cancel-acceptance", headers=f["hp"]
        )
    assert r.status_code == 200, r.text
    _assert_ordered(calls, f["rid"], count=1)
