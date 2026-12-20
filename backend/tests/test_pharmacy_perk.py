"""Pharmacy phone-disclosure perk tests: grant/revoke lifecycle, idempotency,
403, and phone disclosure in the pharmacist feed."""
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
        # Allow callers to pass an explicit phone OR a sentinel; otherwise
        # auto-generate a unique one.
        if phone.startswith("auto-"):
            phone = f"0900000{counter['i']:03d}"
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


def _create_pharmacist_profile(db_session, user):
    from app.models.pharmacist_profile import PharmacistProfile
    from app.core.algeria import codes_to_csv
    prof = PharmacistProfile(
        user_id=user.id,
        pharmacy_name="Test Pharmacy",
        pharmacy_address="123 Test St",
        # Set wilaya_codes="19" (Setif) so the pharmacist is on the same
        # wilaya as the default test request and the fail-closed feed
        # lets them see the request. Without this, the new wilaya filter
        # makes them see nothing (legacy None == fail-closed).
        wilaya_codes=codes_to_csv(["19"]),
        proof_document_path="pharmacist_documents/x.pdf",
    )
    db_session.add(prof)
    db_session.commit()
    db_session.refresh(prof)
    return prof


# -----------------------------------------------------------------------
# GET /admin/pharmacies
# -----------------------------------------------------------------------

def test_list_pharmacies_basic(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph)
    r = client.get("/admin/pharmacies", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    assert isinstance(data, list)
    assert len(data) >= 1
    entry = next(d for d in data if d["user_id"] == str(ph.id))
    assert entry["phone_perk_granted"] is False


def _lookup_phone(db_session, role: str) -> str:
    """Return the phone of the most-recently-created user with this role."""
    from app.models.user import User
    u = (
        db_session.query(User)
        .filter(User.role == role)
        .order_by(User.created_at.desc())
        .first()
    )
    assert u is not None
    return u.phone


def test_list_pharmacies_perk_filter(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph1 = create("pharmacist", "auto-")
    ph2 = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph1)
    _create_pharmacist_profile(db_session, ph2)
    # Grant perk to ph2.
    r = client.post(f"/admin/pharmacies/{ph2.id}/phone-perk", headers=ha)
    assert r.status_code == 200, r.text
    # Filter for perked.
    r = client.get("/admin/pharmacies?perk=true", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    ids = [d["user_id"] for d in data]
    assert str(ph2.id) in ids
    assert str(ph1.id) not in ids
    # Filter for non-perked.
    r = client.get("/admin/pharmacies?perk=false", headers=ha)
    assert r.status_code == 200, r.text
    data = r.json()
    ids = [d["user_id"] for d in data]
    assert str(ph1.id) in ids
    assert str(ph2.id) not in ids


def test_list_pharmacies_pagination(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    for _ in range(5):
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph)
    r = client.get("/admin/pharmacies?limit=2&offset=0", headers=ha)
    assert r.status_code == 200, r.text
    assert len(r.json()) == 2
    r = client.get("/admin/pharmacies?limit=2&offset=2", headers=ha)
    assert r.status_code == 200, r.text
    assert len(r.json()) == 2


# -----------------------------------------------------------------------
# POST /admin/pharmacies/{user_id}/phone-perk
# -----------------------------------------------------------------------

def test_grant_perk_success(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph)
    r = client.post(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phone_perk_granted"] is True
    assert body["user_id"] == str(ph.id)
    # Verify DB state.
    db_session.expire_all()
    from app.models.pharmacist_profile import PharmacistProfile
    prof = db_session.query(PharmacistProfile).filter_by(user_id=ph.id).first()
    assert prof.phone_perk_granted is True


def test_grant_perk_idempotent(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph)
    r1 = client.post(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    assert r1.status_code == 200
    assert r1.json()["phone_perk_granted"] is True
    r2 = client.post(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    assert r2.status_code == 200
    assert r2.json()["phone_perk_granted"] is True
    # Only one audit log for the grant.
    from app.models.audit_log import AuditLog
    logs = db_session.query(AuditLog).filter(
        AuditLog.action == "phone_perk_granted",
    ).all()
    assert len(logs) == 1


# -----------------------------------------------------------------------
# DELETE /admin/pharmacies/{user_id}/phone-perk
# -----------------------------------------------------------------------

def test_revoke_perk_success(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph)
    # Grant first.
    client.post(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    # Revoke.
    r = client.delete(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["phone_perk_granted"] is False
    # Verify DB.
    db_session.expire_all()
    from app.models.pharmacist_profile import PharmacistProfile
    prof = db_session.query(PharmacistProfile).filter_by(user_id=ph.id).first()
    assert prof.phone_perk_granted is False


def test_revoke_perk_idempotent(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph)
    # Revoke when already false.
    r1 = client.delete(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    assert r1.status_code == 200
    assert r1.json()["phone_perk_granted"] is False
    r2 = client.delete(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    assert r2.status_code == 200
    assert r2.json()["phone_perk_granted"] is False
    # No audit log for idempotent revoke.
    from app.models.audit_log import AuditLog
    logs = db_session.query(AuditLog).filter(
        AuditLog.action == "phone_perk_revoked",
    ).all()
    assert len(logs) == 0


# -----------------------------------------------------------------------
# 403: non-admin cannot access
# -----------------------------------------------------------------------

def test_patient_cannot_grant_perk(client, db_session):
    from sqlalchemy import text
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    ph = create("pharmacist", "auto-")
    hp = login(pat.phone)
    ph_id = db_session.execute(
        text("SELECT id FROM users WHERE phone = :p"),
        {"p": ph.phone},
    ).scalar()
    r = client.post(f"/admin/pharmacies/{ph_id}/phone-perk", headers=hp)
    assert r.status_code == 403


def test_pharmacist_cannot_revoke_perk(client, db_session):
    from sqlalchemy import text
    create, login = _helpers(client, db_session)
    me = create("pharmacist", "auto-")
    target = create("pharmacist", "auto-")
    hh = login(me.phone)
    target_id = db_session.execute(
        text("SELECT id FROM users WHERE phone = :p"),
        {"p": target.phone},
    ).scalar()
    r = client.delete(f"/admin/pharmacies/{target_id}/phone-perk", headers=hh)
    assert r.status_code == 403


def test_patient_cannot_list_pharmacies(client, db_session):
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    hp = login(pat.phone)
    r = client.get("/admin/pharmacies", headers=hp)
    assert r.status_code == 403


# -----------------------------------------------------------------------
# 404: non-existent user
# -----------------------------------------------------------------------

def test_grant_perk_not_found(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    r = client.post(
        f"/admin/pharmacies/{uuid.uuid4()}/phone-perk", headers=ha,
    )
    assert r.status_code == 404


def test_revoke_perk_not_found(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    r = client.delete(
        f"/admin/pharmacies/{uuid.uuid4()}/phone-perk", headers=ha,
    )
    assert r.status_code == 404


# -----------------------------------------------------------------------
# 400: non-pharmacist user
# -----------------------------------------------------------------------

def test_grant_perk_not_pharmacist(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    patient = create("patient", "auto-")
    r = client.post(f"/admin/pharmacies/{patient.id}/phone-perk", headers=ha)
    assert r.status_code == 400


# -----------------------------------------------------------------------
# Perk affects phone disclosure in feed
# -----------------------------------------------------------------------

def test_perk_shows_phone_in_active(client, db_session):
    """When a pharmacist holds the perk, the active endpoint includes phone."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_lookup_phone(db_session, "admin"))
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph)
    # Create a patient with a phone.
    from app.core.security import hash_password
    from app.models.user import User
    patient = User(
        name="PhonePatient", phone="0612345678",
        password_hash=hash_password("SuperSecret1"),
        role="patient", status="active", token_version=0,
    )
    db_session.add(patient)
    db_session.commit()
    db_session.refresh(patient)
    hp = login(patient.phone)
    hh = login(ph.phone)
    # Patient creates a request.
    post_resp = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]})
    assert post_resp.status_code == 201
    req_id = post_resp.json()["id"]
    # Pharmacist sees no phone before perk.
    r = client.get("/requests/active?limit=10", headers=hh)
    assert r.status_code == 200
    items = r.json()
    assert len(items) >= 1
    item = next(i for i in items if i["id"] == req_id)
    assert "patient" in item
    assert "phone" not in item["patient"]
    # Grant perk.
    client.post(f"/admin/pharmacies/{ph.id}/phone-perk", headers=ha)
    db_session.expire_all()
    # Pharmacist sees phone after perk.
    r = client.get("/requests/active?limit=10", headers=hh)
    assert r.status_code == 200
    items = r.json()
    item = next(i for i in items if i["id"] == req_id)
    assert item["patient"]["phone"] == "0612345678"

