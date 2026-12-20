"""Pharmacy-response tests: submit, accept."""
import io
import uuid


def _png():
    return {"image": ("x.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200), "image/png")}


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0900009{counter['i']:03d}"
        u = User(name=role.title(), phone=phone,
                 password_hash=hash_password("SuperSecret1"),
                 role=role, status=status, token_version=0)
        db_session.add(u); db_session.commit(); db_session.refresh(u)
        return u

    def _login(phone):
        r = client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"})
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _create, _login


def _latest(db_session, role: str):
    from app.models.user import User
    return (
        db_session.query(User)
        .filter(User.role == role)
        .order_by(User.created_at.desc())
        .first()
    )


def test_submit_response_success(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    r = client.post(f"/requests/{rid}/responses", headers=hh,
                    json={"response_status": "YES"})
    assert r.status_code == 201, r.text
    assert r.json()["response_status"] == "YES"


def test_submit_response_twice_conflicts(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    client.post(f"/requests/{rid}/responses", headers=hh,
                json={"response_status": "YES"})
    r = client.post(f"/requests/{rid}/responses", headers=hh,
                    json={"response_status": "NO"})
    assert r.status_code == 409


def test_duplicate_response_rollback_and_recovery(client, db_session):
    """After a duplicate response is rejected (409), the session is clean
    and subsequent operations still succeed (rollback did not corrupt state)."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]

    r1 = client.post(f"/requests/{rid}/responses", headers=hh,
                     json={"response_status": "YES"})
    assert r1.status_code == 201

    r2 = client.post(f"/requests/{rid}/responses", headers=hh,
                     json={"response_status": "NO"})
    assert r2.status_code == 409
    assert r2.json()["detail"] == "You have already responded to this request"

    r3 = client.get("/responses/history", headers=hh)
    assert r3.status_code == 200

    from app.models.pharmacy_response import PharmacyResponse
    count = db_session.query(PharmacyResponse).filter(
        PharmacyResponse.request_id == uuid.UUID(rid)
    ).count()
    assert count == 1


def test_accept_response(client, db_session):
    """Phase 17 — accepting moves the request to pending_fulfillment, NOT
    fulfilled. The responding pharmacist must call confirm-fulfillment next."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    resp_id = client.post(f"/requests/{rid}/responses", headers=hh,
                          json={"response_status": "YES"}).json()["id"]
    r = client.post(f"/responses/{resp_id}/accept", headers=hp)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "pending_fulfillment"

    confirm = client.post(f"/requests/{rid}/confirm-fulfillment", headers=hh)
    assert confirm.status_code == 200, confirm.text
    assert confirm.json()["status"] == "fulfilled"

