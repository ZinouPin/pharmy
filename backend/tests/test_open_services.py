"""Open Services directory tests (pharmacy presence + curated entries).

Pharmacy effective-OPEN = approved account + manual ``is_open`` +
``last_seen_at`` within PRESENCE_THRESHOLD_SECONDS (lazy read-time
evaluation — no sweep). Truth table:

* connected + manual OPEN   -> listed
* connected + manual CLOSED -> hidden
* stale     + manual OPEN   -> hidden
* stale     + manual CLOSED -> hidden

Entries (dentist/doctor/clinic) are admin-curated: ``is_active`` +
``is_open`` gates; address and GPS stay independent; patient DTOs
never carry coordinates or internal metadata.
"""
from datetime import timedelta

FRESH_PW = "SuperSecret1"


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        phone = f"0970000{counter['i']:03d}"
        u = User(
            name=f"{role.title()}{counter['i']}",
            phone=phone,
            password_hash=hash_password(FRESH_PW),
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
            "/auth/login", json={"phone": user.phone, "password": FRESH_PW}
        )
        assert r.status_code == 200, r.text
        return {"Authorization": f"Bearer {r.json()['access_token']}"}

    return _create, _login


def _profile(db_session, user, *, wilaya="16", name="Pharmacie X",
             address="12 Rue Didouche, Alger", is_open=False,
             last_seen=None, gps=None):
    from app.core.algeria import codes_to_csv
    from app.models.pharmacist_profile import PharmacistProfile

    prof = PharmacistProfile(
        user_id=user.id,
        pharmacy_name=name,
        pharmacy_address=address,
        wilaya_codes=codes_to_csv([wilaya]),
        proof_document_path="pharmacist_documents/x.pdf",
        phone_perk_granted=False,
        navigation_perk_granted=False,
        is_open=is_open,
        last_seen_at=last_seen,
    )
    if gps is not None:
        prof.gps_latitude, prof.gps_longitude = gps
    db_session.add(prof)
    db_session.commit()
    db_session.refresh(prof)
    return prof


def _beat(client, headers):
    r = client.post("/me/presence/heartbeat", headers=headers)
    assert r.status_code == 200, r.text
    return r.json()


def _now():
    from app.core.timeutil import utcnow

    return utcnow()


# -----------------------------------------------------------------------
# presence endpoints
# -----------------------------------------------------------------------

def test_heartbeat_records_last_seen_and_defaults_closed(client, db_session):
    create, login = _helpers(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm)
    hp = login(pharm)
    body = _beat(client, hp)
    assert body["is_open"] is False
    assert body["last_seen_at"] is not None


def test_open_status_round_trip(client, db_session):
    create, login = _helpers(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm)
    hp = login(pharm)
    r = client.put("/me/open-status", json={"is_open": True}, headers=hp)
    assert r.status_code == 200, r.text
    assert r.json() == {"is_open": True}
    r = client.put("/me/open-status", json={"is_open": False}, headers=hp)
    assert r.json() == {"is_open": False}


def test_get_open_status_round_trip(client, db_session):
    create, login = _helpers(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm)
    hp = login(pharm)
    assert client.get("/me/open-status", headers=hp).json() == {"is_open": False}
    client.put("/me/open-status", json={"is_open": True}, headers=hp)
    assert client.get("/me/open-status", headers=hp).json() == {"is_open": True}


def test_open_status_forbidden_for_patients(client, db_session):
    create, login = _helpers(client, db_session)
    pat = create("patient")
    pp = login(pat)
    r = client.put("/me/open-status", json={"is_open": True}, headers=pp)
    assert r.status_code == 403, r.text
    r = client.post("/me/presence/heartbeat", headers=pp)
    assert r.status_code == 403, r.text


def test_presence_requires_auth(client, db_session):
    assert client.post("/me/presence/heartbeat").status_code == 401
    assert client.put("/me/open-status", json={"is_open": True}).status_code == 401


def test_offline_beacon_clears_last_seen(client, db_session):
    create, login = _helpers(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm, is_open=True)
    hp = login(pharm)
    _beat(client, hp)
    r = client.post("/me/presence/offline", headers=hp)
    assert r.status_code == 200, r.text
    # Immediately reads CLOSED even with the manual flag ON.
    pat = create("patient")
    pp = login(pat)
    r = client.get("/open-services/pharmacies?wilaya=16", headers=pp)
    assert r.status_code == 200, r.text
    assert r.json() == []


def test_is_fresh_unit_semantics():
    from app.services.presence_service import is_fresh

    assert is_fresh(None) is False
    assert is_fresh(_now() - timedelta(seconds=10)) is True
    assert is_fresh(_now() - timedelta(seconds=3600)) is False


# -----------------------------------------------------------------------
# pharmacy listing — truth table + wilaya scope
# -----------------------------------------------------------------------

def _open_setup(client, db_session):
    """One patient + headers; returns (create, login, patient_headers)."""
    create, login = _helpers(client, db_session)
    pat = create("patient")
    return create, login, login(pat)


def test_connected_open_pharmacy_listed(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm, is_open=True)
    _beat(client, login(pharm))
    r = client.get("/open-services/pharmacies?wilaya=16", headers=pp)
    assert r.status_code == 200, r.text
    rows = r.json()
    assert len(rows) == 1
    row = rows[0]
    assert row["pharmacy_name"] == "Pharmacie X"
    assert row["pharmacy_address"] == "12 Rue Didouche, Alger"
    assert row["phone"] == pharm.phone
    assert row["distance_km"] is None  # no patient location sent


def test_connected_closed_pharmacy_hidden(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    pharm = create("pharmacist")
    _profile(db_session, pharm, is_open=False)
    _beat(client, login(pharm))
    r = client.get("/open-services/pharmacies?wilaya=16", headers=pp)
    assert r.json() == []


def test_stale_open_pharmacy_hidden(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    pharm = create("pharmacist")
    _profile(
        db_session, pharm, is_open=True,
        last_seen=_now() - timedelta(seconds=3600),
    )
    # No heartbeat -> stale -> hidden despite manual OPEN.
    r = client.get("/open-services/pharmacies?wilaya=16", headers=pp)
    assert r.json() == []


def test_reconnect_restores_listing(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    pharm = create("pharmacist")
    _profile(
        db_session, pharm, is_open=True,
        last_seen=_now() - timedelta(seconds=3600),
    )
    hp = login(pharm)
    assert client.get("/open-services/pharmacies?wilaya=16", headers=pp).json() == []
    _beat(client, hp)
    rows = client.get("/open-services/pharmacies?wilaya=16", headers=pp).json()
    assert len(rows) == 1


def test_only_selected_wilaya_listed(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    in_pharm = create("pharmacist")
    _profile(db_session, in_pharm, wilaya="16", name="In Wilaya")
    _beat(client, login(in_pharm))
    out_pharm = create("pharmacist")
    _profile(db_session, out_pharm, wilaya="31", name="Out Wilaya")
    _beat(client, login(out_pharm))
    # Both have is_open False by default -> flip both on via API.
    for u in (in_pharm, out_pharm):
        r = client.put("/me/open-status", json={"is_open": True},
                       headers=login(u))
        assert r.status_code == 200, r.text
    rows = client.get("/open-services/pharmacies?wilaya=16", headers=pp).json()
    assert [r["pharmacy_name"] for r in rows] == ["In Wilaya"]


def test_pending_pharmacist_never_listed(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    pharm = create("pharmacist", status="pending")
    _profile(db_session, pharm, is_open=True,
             last_seen=_now() - timedelta(seconds=5))
    rows = client.get("/open-services/pharmacies?wilaya=16", headers=pp).json()
    assert rows == []


def test_invalid_wilaya_rejected(client, db_session):
    _, _, pp = _open_setup(client, db_session)
    assert client.get("/open-services/pharmacies?wilaya=99",
                      headers=pp).status_code == 422


def test_half_coordinates_rejected(client, db_session):
    _, _, pp = _open_setup(client, db_session)
    r = client.get("/open-services/pharmacies?wilaya=16&patient_latitude=36.7",
                   headers=pp)
    assert r.status_code == 422, r.text


def test_patient_endpoints_require_patient_role(client, db_session):
    create, login, _ = _open_setup(client, db_session)
    pharm = create("pharmacist")
    hp = login(pharm)
    assert client.get("/open-services/pharmacies?wilaya=16",
                      headers=hp).status_code == 403
    assert client.get("/open-services/entries",
                      headers=hp).status_code == 403
    assert client.get("/open-services/pharmacies?wilaya=16").status_code == 401


def test_search_filters_by_name(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    a = create("pharmacist")
    _profile(db_session, a, name="Pharmacie Centrale", is_open=True)
    _beat(client, login(a))
    b = create("pharmacist")
    _profile(db_session, b, name="Pharmacie Nord", is_open=True)
    _beat(client, login(b))
    rows = client.get("/open-services/pharmacies?wilaya=16&search=centrale",
                      headers=pp).json()
    assert [r["pharmacy_name"] for r in rows] == ["Pharmacie Centrale"]


# -----------------------------------------------------------------------
# distance sorting + directions + privacy
# -----------------------------------------------------------------------

def _gps_setup(client, db_session):
    create, login, pp = _open_setup(client, db_session)
    near = create("pharmacist")
    _profile(db_session, near, name="Near", is_open=True,
             gps=(36.71, 3.08))  # ~1.5km from patient point below
    _beat(client, login(near))
    far = create("pharmacist")
    _profile(db_session, far, name="Far", is_open=True,
             gps=(36.30, 2.90))  # ~50km away
    _beat(client, login(far))
    nogps = create("pharmacist")
    _profile(db_session, nogps, name="NoLoc", is_open=True)
    _beat(client, login(nogps))
    return pp


def test_nearest_first_with_distances(client, db_session):
    pp = _gps_setup(client, db_session)
    rows = client.get(
        "/open-services/pharmacies?wilaya=16"
        "&patient_latitude=36.70&patient_longitude=3.06",
        headers=pp,
    ).json()
    assert [r["pharmacy_name"] for r in rows] == ["Near", "Far", "NoLoc"]
    assert rows[0]["distance_km"] is not None
    assert rows[0]["distance_km"] < rows[1]["distance_km"]
    assert rows[2]["distance_km"] is None  # no GPS sorts last


def test_no_patient_location_gives_no_distances(client, db_session):
    pp = _gps_setup(client, db_session)
    rows = client.get("/open-services/pharmacies?wilaya=16",
                      headers=pp).json()
    assert len(rows) == 3
    assert all(r["distance_km"] is None for r in rows)


def test_no_raw_coordinates_leak(client, db_session):
    pp = _gps_setup(client, db_session)
    r = client.get(
        "/open-services/pharmacies?wilaya=16"
        "&patient_latitude=36.70&patient_longitude=3.06",
        headers=pp,
    )
    assert r.status_code == 200, r.text
    body = r.text.lower()
    assert "gps" not in body
    assert "latitude" not in body
    assert "longitude" not in body
    for row in r.json():
        assert set(row.keys()) == {
            "pharmacy_name", "phone", "pharmacy_address",
            "distance_km", "directions_url",
        }


def test_directions_use_gps_with_address_fallback(client, db_session):
    pp = _gps_setup(client, db_session)
    rows = client.get("/open-services/pharmacies?wilaya=16",
                      headers=pp).json()
    by_name = {r["pharmacy_name"]: r for r in rows}
    assert "36.71,3.08" in by_name["Near"]["directions_url"]
    # No GPS -> address-based URL (Google geocodes client-side).
    assert "Didouche" in by_name["NoLoc"]["directions_url"]
    assert "36." not in by_name["NoLoc"]["directions_url"].split("destination=")[1][:4]


def test_empty_wilaya_says_nothing_open(client, db_session):
    _, _, pp = _open_setup(client, db_session)
    assert client.get("/open-services/pharmacies?wilaya=16",
                      headers=pp).json() == []


# -----------------------------------------------------------------------
# entries — admin CRUD + patient visibility
# -----------------------------------------------------------------------

def _admin(client, db_session, create):
    """Admin headers sharing the caller's _create (one phone counter per
    test — separate _helpers() instances would collide on users.phone)."""
    from app.core.security import hash_password
    from app.models.user import User

    adm = create("admin")
    r = client.post(
        "/auth/login", json={"phone": adm.phone, "password": FRESH_PW}
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _entry_payload(**over):
    base = {
        "kind": "dentist",
        "name": "Dr. Benali",
        "phone": "+213661234567",
        "specialty": "Orthodontics",
        "address": "5 Rue des Freres, Alger",
        "wilaya_code": "16",
        "is_open": True,
    }
    base.update(over)
    return base


def test_admin_crud_lifecycle(client, db_session):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    # Create (201).
    r = client.post("/admin/open-services/entries",
                    json=_entry_payload(), headers=ha)
    assert r.status_code == 201, r.text
    entry = r.json()
    assert entry["kind"] == "dentist"
    assert entry["is_open"] is True
    assert entry["is_active"] is True
    eid = entry["id"]
    # Patient sees it.
    pp = login(create("patient"))
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert len(rows) == 1
    row = rows[0]
    assert row["name"] == "Dr. Benali"
    assert row["specialty"] == "Orthodontics"
    assert "gps_latitude" not in row and "gps_longitude" not in row
    # Close -> hidden.
    r = client.patch(f"/admin/open-services/entries/{eid}",
                     json={"is_open": False}, headers=ha)
    assert r.status_code == 200, r.text
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert rows == []
    # Reopen -> visible again.
    client.patch(f"/admin/open-services/entries/{eid}",
                 json={"is_open": True}, headers=ha)
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert len(rows) == 1
    # Disable (soft-delete) -> hidden for good.
    r = client.delete(f"/admin/open-services/entries/{eid}", headers=ha)
    assert r.status_code == 200, r.text
    assert r.json()["is_active"] is False
    rows = client.get("/open-services/entries?kind=dentist", headers=pp).json()
    assert rows == []


def test_admin_address_gps_independence(client, db_session):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    r = client.post(
        "/admin/open-services/entries",
        json=_entry_payload(gps_latitude=36.7, gps_longitude=3.06),
        headers=ha,
    )
    eid = r.json()["id"]
    # Address edit keeps GPS.
    r = client.patch(f"/admin/open-services/entries/{eid}",
                     json={"address": "9 New Street, Alger"}, headers=ha)
    assert r.json()["address"] == "9 New Street, Alger"
    assert r.json()["gps_latitude"] == 36.7
    # GPS edit keeps address.
    r = client.patch(f"/admin/open-services/entries/{eid}",
                     json={"gps_latitude": 36.8}, headers=ha)
    assert r.json()["gps_latitude"] == 36.8
    assert r.json()["gps_longitude"] == 3.06
    assert r.json()["address"] == "9 New Street, Alger"


def test_admin_validation(client, db_session):
    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    assert client.post("/admin/open-services/entries",
                       json=_entry_payload(kind="nurse"),
                       headers=ha).status_code == 422
    assert client.post("/admin/open-services/entries",
                       json=_entry_payload(wilaya_code="99"),
                       headers=ha).status_code == 422
    assert client.post("/admin/open-services/entries",
                       json=_entry_payload(gps_latitude=95.0),
                       headers=ha).status_code == 422
    assert client.get("/admin/open-services/entries/00000000-0000-0000-0000-000000000000",
                      headers=ha).status_code in (404, 405)
    r = client.post("/admin/open-services/entries",
                    json=_entry_payload(), headers=ha)
    eid = r.json()["id"]
    assert client.patch(f"/admin/open-services/entries/{eid}",
                        json={"wilaya_code": "99"},
                        headers=ha).status_code == 422


def test_entry_authz_matrix(client, db_session):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    r = client.post("/admin/open-services/entries",
                    json=_entry_payload(), headers=ha)
    eid = r.json()["id"]
    pat = create("patient")
    pp = login(pat)
    pharm = create("pharmacist")
    hp = login(pharm)
    for headers in (pp, hp):
        assert client.post("/admin/open-services/entries",
                           json=_entry_payload(),
                           headers=headers).status_code == 403
        assert client.patch(f"/admin/open-services/entries/{eid}",
                            json={"is_open": False},
                            headers=headers).status_code == 403
        assert client.delete(f"/admin/open-services/entries/{eid}",
                             headers=headers).status_code == 403
    assert client.get("/admin/open-services/entries").status_code == 401
    # Patient list is open to patients, closed to others unauthenticated.
    assert client.get("/open-services/entries").status_code == 401


def test_entry_kinds_and_search(client, db_session):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    client.post("/admin/open-services/entries",
                json=_entry_payload(kind="doctor", name="Dr. Cherif",
                                    specialty="Cardiology"),
                headers=ha)
    client.post("/admin/open-services/entries",
                json=_entry_payload(kind="clinic", name="Clinique El Amel",
                                    clinic_name="Clinique El Amel"),
                headers=ha)
    pp = login(create("patient"))
    doctors = client.get("/open-services/entries?kind=doctor",
                         headers=pp).json()
    assert [d["name"] for d in doctors] == ["Dr. Cherif"]
    clinics = client.get("/open-services/entries?kind=clinic",
                         headers=pp).json()
    assert clinics[0]["clinic_name"] == "Clinique El Amel"
    found = client.get("/open-services/entries?search=cardio",
                       headers=pp).json()
    assert [d["name"] for d in found] == ["Dr. Cherif"]
    assert client.get("/open-services/entries?kind=nurse",
                      headers=pp).status_code == 422


def test_entry_nearest_first_and_no_coords(client, db_session):
    create, login = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    client.post("/admin/open-services/entries",
                json=_entry_payload(name="Far Dentist",
                                    gps_latitude=36.30, gps_longitude=2.90),
                headers=ha)
    client.post("/admin/open-services/entries",
                json=_entry_payload(name="Near Dentist",
                                    gps_latitude=36.71, gps_longitude=3.08),
                headers=ha)
    pp = login(create("patient"))
    rows = client.get(
        "/open-services/entries?kind=dentist"
        "&patient_latitude=36.70&patient_longitude=3.06",
        headers=pp,
    ).json()
    assert [r["name"] for r in rows] == ["Near Dentist", "Far Dentist"]
    assert rows[0]["distance_km"] < rows[1]["distance_km"]
    assert "gps" not in "".join(rows[0].keys()).lower()
    assert "36.71,3.08" in rows[0]["directions_url"]


def test_entry_audit_rows_written(client, db_session):
    from app.models.audit_log import AuditLog

    create, _ = _helpers(client, db_session)
    ha = _admin(client, db_session, create)
    r = client.post("/admin/open-services/entries",
                    json=_entry_payload(), headers=ha)
    eid = r.json()["id"]
    client.patch(f"/admin/open-services/entries/{eid}",
                 json={"is_open": False}, headers=ha)
    client.delete(f"/admin/open-services/entries/{eid}", headers=ha)
    actions = {
        a.action
        for a in db_session.query(AuditLog)
        .filter(AuditLog.entity_type == "open_service_entry")
        .all()
    }
    assert {
        "open_service_entry_created",
        "open_service_entry_updated",
        "open_service_entry_disabled",
    } <= actions
