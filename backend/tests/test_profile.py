"""Self-service profile (wilaya preference) endpoint tests.

Covers GET/PUT /me/patient-profile and GET/PUT /me/pharmacist-profile:
read defaults, happy-path updates, validation 422s, and role guards.

Note: we do NOT test the "pending pharmacist blocked at the profile
endpoint" case here because the auth layer already rejects non-approved
pharmacists at /auth/login with a uniform 401 (see auth_service.py:257,
deliberate to avoid status enumeration). The endpoint-level
get_current_approved_pharmacist guard is defense-in-depth; exercising it
through HTTP is not possible without bypassing login.
"""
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


def _lookup_phone(db_session, role: str) -> str:
    from app.models.user import User

    u = (
        db_session.query(User)
        .filter(User.role == role)
        .order_by(User.created_at.desc())
        .first()
    )
    assert u is not None
    return u.phone


def _create_pharmacist_profile(db_session, user, wilaya_csv):
    from app.models.pharmacist_profile import PharmacistProfile

    prof = PharmacistProfile(
        user_id=user.id,
        pharmacy_name="Test Pharmacy",
        pharmacy_address="123 Test St",
        wilaya_codes=wilaya_csv,
        proof_document_path="pharmacist_documents/x.pdf",
    )
    db_session.add(prof)
    db_session.commit()
    db_session.refresh(prof)
    return prof


# -----------------------------------------------------------------------
# GET /me/patient-profile
# -----------------------------------------------------------------------

def test_get_patient_profile_default_none(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    r = client.get("/me/patient-profile", headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {"default_wilaya_code": None}
    # Profile data must never be cached like the public wilaya list.
    assert r.headers.get("cache-control") == "no-store"


def test_get_patient_profile_requires_patient_role(client, db_session):
    create, login = _helpers(client, db_session)
    # An approved pharmacist hitting the patient endpoint is rejected by the
    # role guard (not by login, which succeeds for approved pharmacists).
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.get("/me/patient-profile", headers=h)
    assert r.status_code == 403, r.text


# -----------------------------------------------------------------------
# PUT /me/patient-profile
# -----------------------------------------------------------------------

def test_put_patient_profile_sets_code(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    r = client.put(
        "/me/patient-profile", headers=h, json={"default_wilaya_code": "19"}
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"default_wilaya_code": "19"}

    # A re-read returns the persisted value.
    r2 = client.get("/me/patient-profile", headers=h)
    assert r2.json() == {"default_wilaya_code": "19"}


def test_put_patient_profile_clears_with_null(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    client.put(
        "/me/patient-profile", headers=h, json={"default_wilaya_code": "06"}
    )
    r = client.put(
        "/me/patient-profile", headers=h, json={"default_wilaya_code": None}
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"default_wilaya_code": None}


def test_put_patient_profile_rejects_unknown_code(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    r = client.put(
        "/me/patient-profile", headers=h, json={"default_wilaya_code": "XX"}
    )
    assert r.status_code == 422, r.text


# -----------------------------------------------------------------------
# GET /me/pharmacist-profile
# -----------------------------------------------------------------------

def test_get_pharmacist_profile_returns_list(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,06,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.get("/me/pharmacist-profile", headers=h)
    assert r.status_code == 200, r.text
    # csv_to_codes preserves storage order; the CSV was stored as ",19,06,".
    assert r.json() == {"wilaya_codes": ["19", "06"]}
    assert r.headers.get("cache-control") == "no-store"


def test_get_pharmacist_profile_empty_when_no_codes(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    # Profile exists but wilaya_codes is NULL (legacy / fail-closed).
    _create_pharmacist_profile(db_session, ph, None)
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.get("/me/pharmacist-profile", headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {"wilaya_codes": []}


def test_get_pharmacist_profile_requires_pharmacist_role(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    r = client.get("/me/pharmacist-profile", headers=h)
    assert r.status_code == 403, r.text


# -----------------------------------------------------------------------
# PUT /me/pharmacist-profile
# -----------------------------------------------------------------------

def test_put_pharmacist_profile_replaces_codes(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.put(
        "/me/pharmacist-profile",
        headers=h,
        json={"wilaya_codes": ["31", "06", "25"]},
    )
    assert r.status_code == 200, r.text
    # normalise_wilaya_codes sorts + dedupes; storage is deterministic.
    assert r.json() == {"wilaya_codes": ["06", "25", "31"]}

    # Persists across requests.
    r2 = client.get("/me/pharmacist-profile", headers=h)
    assert r2.json() == {"wilaya_codes": ["06", "25", "31"]}


def test_put_pharmacist_profile_dedupes(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.put(
        "/me/pharmacist-profile",
        headers=h,
        json={"wilaya_codes": ["19", "19", "06"]},
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"wilaya_codes": ["06", "19"]}


def test_put_pharmacist_profile_rejects_empty(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.put(
        "/me/pharmacist-profile", headers=h, json={"wilaya_codes": []}
    )
    assert r.status_code == 422, r.text


def test_put_pharmacist_profile_rejects_unknown_code(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.put(
        "/me/pharmacist-profile",
        headers=h,
        json={"wilaya_codes": ["19", "ZZ"]},
    )
    assert r.status_code == 422, r.text


def test_put_pharmacist_profile_requires_pharmacist_role(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    r = client.put(
        "/me/pharmacist-profile", headers=h, json={"wilaya_codes": ["06"]}
    )
    assert r.status_code == 403, r.text
