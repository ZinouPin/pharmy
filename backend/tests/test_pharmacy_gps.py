"""Admin GPS location tests (location-architecture split).

Covers the separation between the pharmacist-entered visible address
(``pharmacy_address``, patient facing) and the admin-controlled GPS
coordinates (``gps_latitude`` / ``gps_longitude``, geo-authoritative):

* new profiles default to GPS NULL (existing rows stay NULL)
* ``PUT /admin/pharmacies/{id}/gps-location`` — set / update / 422s
* ``DELETE .../gps-location`` — clear back to NULL
* authZ: non-admins cannot write; missing/non-pharmacist targets 404/400
* independence both directions (address edit keeps GPS; GPS edit keeps address)
* pharmacist ``PUT /me/pharmacist-profile`` cannot smuggle GPS fields
* ``GET /admin/pharmacies`` carries GPS; patient YES responses do not
* audit rows written for set/clear
"""
import io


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
            phone = f"0900000{counter['i']:03d}"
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


def _create_pharmacist_profile(db_session, user, address="123 Test St"):
    from app.core.algeria import codes_to_csv
    from app.models.pharmacist_profile import PharmacistProfile

    prof = PharmacistProfile(
        user_id=user.id,
        pharmacy_name="Test Pharmacy",
        pharmacy_address=address,
        wilaya_codes=codes_to_csv(["19"]),
        proof_document_path="pharmacist_documents/x.pdf",
        navigation_perk_granted=False,
        phone_perk_granted=False,
    )
    db_session.add(prof)
    db_session.commit()
    db_session.refresh(prof)
    return prof


def _admin_headers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    u = User(
        name="Admin",
        phone="0990004700",
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    r = client.post(
        "/auth/login", json={"phone": "0990004700", "password": "SuperSecret1"}
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _profile_row(db_session, user):
    from app.models.pharmacist_profile import PharmacistProfile

    return (
        db_session.query(PharmacistProfile)
        .filter(PharmacistProfile.user_id == user.id)
        .one()
    )


# -----------------------------------------------------------------------
# defaults (existing rows stay NULL)
# -----------------------------------------------------------------------

def test_new_profile_gps_defaults_null(client, db_session):
    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    row = _profile_row(db_session, pharm)
    assert row.gps_latitude is None
    assert row.gps_longitude is None
    assert row.pharmacy_address == "123 Test St"


def test_admin_list_carries_null_gps(client, db_session):
    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    ha = _admin_headers(client, db_session)
    r = client.get("/admin/pharmacies", headers=ha)
    assert r.status_code == 200, r.text
    row = [p for p in r.json() if p["user_id"] == str(pharm.id)][0]
    assert row["gps_latitude"] is None
    assert row["gps_longitude"] is None
    assert row["pharmacy_address"] == "123 Test St"


# -----------------------------------------------------------------------
# admin set / update / clear
# -----------------------------------------------------------------------

def test_admin_set_gps_keeps_address(client, db_session):
    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm, address="12 Rue Didouche")
    ha = _admin_headers(client, db_session)
    r = client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 36.7538, "longitude": 3.0588},
        headers=ha,
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["gps_latitude"] == 36.7538
    assert body["gps_longitude"] == 3.0588
    row = _profile_row(db_session, pharm)
    assert (row.gps_latitude, row.gps_longitude) == (36.7538, 3.0588)
    # Visible address untouched.
    assert row.pharmacy_address == "12 Rue Didouche"


def test_admin_update_gps_overwrites_coordinates_only(client, db_session):
    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    ha = _admin_headers(client, db_session)
    client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 36.0, "longitude": 3.0},
        headers=ha,
    )
    r = client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 35.6762, "longitude": -0.5914},
        headers=ha,
    )
    assert r.status_code == 200, r.text
    row = _profile_row(db_session, pharm)
    assert (row.gps_latitude, row.gps_longitude) == (35.6762, -0.5914)
    assert row.pharmacy_address == "123 Test St"


def test_admin_clear_gps_back_to_null(client, db_session):
    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    ha = _admin_headers(client, db_session)
    client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 36.0, "longitude": 3.0},
        headers=ha,
    )
    r = client.delete(f"/admin/pharmacies/{pharm.id}/gps-location", headers=ha)
    assert r.status_code == 200, r.text
    assert r.json()["gps_latitude"] is None
    assert r.json()["gps_longitude"] is None
    row = _profile_row(db_session, pharm)
    assert row.gps_latitude is None and row.gps_longitude is None
    assert row.pharmacy_address == "123 Test St"


def test_admin_set_gps_rejects_out_of_range(client, db_session):
    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    ha = _admin_headers(client, db_session)
    for payload in (
        {"latitude": 91.0, "longitude": 3.0},
        {"latitude": -91.0, "longitude": 3.0},
        {"latitude": 36.0, "longitude": 180.5},
        {"latitude": 36.0, "longitude": -180.5},
        {"latitude": 36.0},
        {"longitude": 3.0},
        {"latitude": "north", "longitude": 3.0},
    ):
        r = client.put(
            f"/admin/pharmacies/{pharm.id}/gps-location",
            json=payload,
            headers=ha,
        )
        assert r.status_code == 422, (payload, r.text)
    row = _profile_row(db_session, pharm)
    assert row.gps_latitude is None and row.gps_longitude is None


def test_admin_set_gps_unknown_or_non_pharmacist(client, db_session):
    import uuid

    create, _ = _helpers(client, db_session)
    pat = create("patient", "auto-")
    ha = _admin_headers(client, db_session)
    r = client.put(
        f"/admin/pharmacies/{uuid.uuid4()}/gps-location",
        json={"latitude": 36.0, "longitude": 3.0},
        headers=ha,
    )
    assert r.status_code == 404
    r = client.put(
        f"/admin/pharmacies/{pat.id}/gps-location",
        json={"latitude": 36.0, "longitude": 3.0},
        headers=ha,
    )
    assert r.status_code == 400
    r = client.delete(f"/admin/pharmacies/{uuid.uuid4()}/gps-location", headers=ha)
    assert r.status_code == 404


def test_gps_endpoints_reject_non_admin(client, db_session):
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    hp, hph = login(pat.phone), login(pharm.phone)
    payload = {"latitude": 36.0, "longitude": 3.0}
    for headers in (hp, hph):
        r = client.put(
            f"/admin/pharmacies/{pharm.id}/gps-location",
            json=payload,
            headers=headers,
        )
        assert r.status_code in (401, 403), r.text
        r = client.delete(
            f"/admin/pharmacies/{pharm.id}/gps-location", headers=headers
        )
        assert r.status_code in (401, 403), r.text
    r = client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location", json=payload
    )
    assert r.status_code in (401, 403)
    row = _profile_row(db_session, pharm)
    assert row.gps_latitude is None and row.gps_longitude is None


def test_gps_set_and_clear_write_audit_rows(client, db_session):
    from app.models.audit_log import AuditLog

    create, _ = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    ha = _admin_headers(client, db_session)
    client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 36.0, "longitude": 3.0},
        headers=ha,
    )
    client.delete(f"/admin/pharmacies/{pharm.id}/gps-location", headers=ha)
    actions = [
        a.action
        for a in db_session.query(AuditLog)
        .filter(AuditLog.entity_id == pharm.id)
        .order_by(AuditLog.created_at.asc())
        .all()
    ]
    assert "gps_location_set" in actions
    assert "gps_location_cleared" in actions


# -----------------------------------------------------------------------
# independence: pharmacist address edits never touch GPS
# -----------------------------------------------------------------------

def test_pharmacist_address_edit_preserves_gps(client, db_session):
    create, login = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm, address="Old Address")
    ha = _admin_headers(client, db_session)
    client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 36.1, "longitude": 3.1},
        headers=ha,
    )
    hph = login(pharm.phone)
    r = client.put(
        "/me/pharmacist-profile",
        json={"wilaya_codes": ["19"], "pharmacy_address": "New Address 456"},
        headers=hph,
    )
    assert r.status_code == 200, r.text
    row = _profile_row(db_session, pharm)
    assert row.pharmacy_address == "New Address 456"
    assert (row.gps_latitude, row.gps_longitude) == (36.1, 3.1)


def test_pharmacist_profile_put_cannot_smuggle_gps(client, db_session):
    """Extra GPS keys in the pharmacist PUT body are ignored, not stored."""
    create, login = _helpers(client, db_session)
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    hph = login(pharm.phone)
    r = client.put(
        "/me/pharmacist-profile",
        json={
            "wilaya_codes": ["19"],
            "pharmacy_address": "123 Test St",
            "gps_latitude": 36.9,
            "gps_longitude": 3.9,
        },
        headers=hph,
    )
    assert r.status_code == 200, r.text
    row = _profile_row(db_session, pharm)
    assert row.gps_latitude is None and row.gps_longitude is None


# -----------------------------------------------------------------------
# patient surface: visible address, never GPS
# -----------------------------------------------------------------------

def test_patient_yes_response_shows_address_without_gps(client, db_session):
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm, address="Pharmacy Address 123")
    ha = _admin_headers(client, db_session)
    client.put(
        f"/admin/pharmacies/{pharm.id}/gps-location",
        json={"latitude": 36.7538, "longitude": 3.0588},
        headers=ha,
    )
    hp = login(pat.phone)
    r = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"description": "x", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    hph = login(pharm.phone)
    r2 = client.post(
        f"/requests/{rid}/responses",
        headers=hph,
        json={"response_status": "YES"},
    )
    assert r2.status_code == 201, r2.text
    r3 = client.get(f"/my-requests/{rid}/responses", headers=hp)
    assert r3.status_code == 200, r3.text
    item = r3.json()["responses"][0]
    assert item["response_status"] == "YES"
    # Visible address revealed; GPS never leaks on the patient surface.
    assert item["pharmacy_address"] == "Pharmacy Address 123"
    assert "gps_latitude" not in item
    assert "gps_longitude" not in item
    assert "gps" not in " ".join(item.keys()).lower()
