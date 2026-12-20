"""POST /notifications/read-all — bulk mark-read endpoint.

Covers the happy path (only the caller's rows are flipped), the cross-user
isolation guarantee (the endpoint never touches another user's rows), and the
idempotent empty case (no unread → updated_count=0). Endpoint relies on the
auth-gated ``get_current_user`` dependency already covered by ``test_rbac``.
"""
from app.core.security import hash_password
from app.models.notification import Notification
from app.models.user import User


def _make_user(db_session, phone: str, role: str = "patient") -> User:
    u = User(
        name=f"User{phone[-4:]}",
        phone=phone,
        password_hash=hash_password("SuperSecret1"),
        role=role,
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    return u


def _phone():
    if not hasattr(_phone, "counter"):
        _phone.counter = 0
    _phone.counter += 1
    return f"0900000{_phone.counter:03d}"


def test_read_all_marks_only_callers_unread_rows(client, db_session, register_helpers):
    _create, _login = register_helpers

    user = _create("patient", _phone())

    db_session.add_all(
        [
            Notification(user_id=user.id, type="t", title="u1", message="m", is_read=False),
            Notification(user_id=user.id, type="t", title="u2", message="m", is_read=False),
            Notification(user_id=user.id, type="t", title="u3", message="m", is_read=True),
        ]
    )
    db_session.commit()

    headers = _login(user.phone)
    r = client.post("/notifications/read-all", headers=headers)
    assert r.status_code == 200, r.text
    assert r.json() == {"updated_count": 2}

    statuses = {
        n.title: n.is_read
        for n in db_session.query(Notification).filter_by(user_id=user.id).all()
    }
    assert statuses == {"u1": True, "u2": True, "u3": True}


def test_read_all_isolates_other_users(client, db_session, register_helpers):
    _create, _login = register_helpers

    caller = _create("patient", _phone())
    other = _create("patient", _phone())

    db_session.add_all(
        [
            Notification(user_id=caller.id, type="t", title="mine", message="m", is_read=False),
            Notification(user_id=other.id, type="t", title="theirs", message="m", is_read=False),
        ]
    )
    db_session.commit()

    headers = _login(caller.phone)
    r = client.post("/notifications/read-all", headers=headers)
    assert r.status_code == 200
    assert r.json()["updated_count"] == 1

    own = db_session.query(Notification).filter_by(user_id=caller.id).first()
    theirs = db_session.query(Notification).filter_by(user_id=other.id).first()
    assert own.is_read is True
    assert theirs.is_read is False, "bulk update must NOT touch another user's rows"


def test_read_all_idempotent_when_nothing_unread(client, db_session, register_helpers):
    _create, _login = register_helpers
    user = _create("patient", _phone())

    db_session.add_all(
        [
            Notification(user_id=user.id, type="t", title="r1", message="m", is_read=True),
            Notification(user_id=user.id, type="t", title="r2", message="m", is_read=True),
        ]
    )
    db_session.commit()

    headers = _login(user.phone)
    r = client.post("/notifications/read-all", headers=headers)
    assert r.status_code == 200
    assert r.json() == {"updated_count": 0}

    rows = db_session.query(Notification).filter_by(user_id=user.id).all()
    assert all(n.is_read for n in rows)
