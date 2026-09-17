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


def test_get_patient_profile_reads_db_when_auth_cache_hits(client, db_session, monkeypatch):
    """Regression: the auth dependency returns a cached/transient User on a
    Redis auth-info cache hit, and that cached object's
    ``default_wilaya_code`` is ALWAYS None (the cached dict carries only
    token_version/status/role/phone/name). The GET must reload from the DB,
    or every cache hit shows "not set" right after a successful save.
    """
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    # Persist a saved wilaya.
    r = client.put(
        "/me/patient-profile", headers=h, json={"default_wilaya_code": "19"}
    )
    assert r.status_code == 200, r.text

    # Simulate a warm Redis auth cache: get_user_auth returns a cached dict
    # WITHOUT default_wilaya_code (mirroring _build_cached_user's fields).
    import app.api.deps as deps_mod

    fake_cached = {
        "token_version": 0,
        "status": "active",
        "role": "patient",
        "phone": _lookup_phone(db_session, "patient"),
        "name": "Patient",
    }
    monkeypatch.setattr(deps_mod.cache, "get_user_auth", lambda uid: fake_cached)

    r2 = client.get("/me/patient-profile", headers=h)
    assert r2.status_code == 200, r2.text
    # MUST read the DB value, not the cached user's None.
    assert r2.json() == {"default_wilaya_code": "19"}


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
    # The response also carries the pharmacy_address (the existing
    # `pharmacy_address="123 Test St"` set by the test helper).
    assert r.json() == {
        "wilaya_codes": ["19", "06"],
        "pharmacy_address": "123 Test St",
    }
    assert r.headers.get("cache-control") == "no-store"


def test_get_pharmacist_profile_empty_when_no_codes(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    # Profile exists but wilaya_codes is NULL (legacy / fail-closed).
    _create_pharmacist_profile(db_session, ph, None)
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.get("/me/pharmacist-profile", headers=h)
    assert r.status_code == 200, r.text
    assert r.json() == {
        "wilaya_codes": [],
        "pharmacy_address": "123 Test St",
    }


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
        json={
            "wilaya_codes": ["31", "06", "25"],
            "pharmacy_address": "1 Rue Didouche Mourad, Alger",
        },
    )
    assert r.status_code == 200, r.text
    # normalise_wilaya_codes sorts + dedupes; storage is deterministic.
    assert r.json() == {
        "wilaya_codes": ["06", "25", "31"],
        "pharmacy_address": "1 Rue Didouche Mourad, Alger",
    }

    # Persists across requests.
    r2 = client.get("/me/pharmacist-profile", headers=h)
    assert r2.json() == {
        "wilaya_codes": ["06", "25", "31"],
        "pharmacy_address": "1 Rue Didouche Mourad, Alger",
    }


def test_put_pharmacist_profile_dedupes(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.put(
        "/me/pharmacist-profile",
        headers=h,
        json={
            "wilaya_codes": ["19", "19", "06"],
            "pharmacy_address": "anywhere",
        },
    )
    assert r.status_code == 200, r.text
    assert r.json() == {
        "wilaya_codes": ["06", "19"],
        "pharmacy_address": "anywhere",
    }


def test_put_pharmacist_profile_rejects_empty(client, db_session):
    create, login = _helpers(client, db_session)
    ph = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, ph, ",19,")
    h = login(_lookup_phone(db_session, "pharmacist"))
    r = client.put(
        "/me/pharmacist-profile",
        headers=h,
        json={"wilaya_codes": [], "pharmacy_address": "anywhere"},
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
        json={"wilaya_codes": ["19", "ZZ"], "pharmacy_address": "anywhere"},
    )
    assert r.status_code == 422, r.text


def test_put_pharmacist_profile_requires_pharmacist_role(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    h = login(_lookup_phone(db_session, "patient"))
    # Send a valid body so the request reaches the auth check (the
    # patient role must be rejected at the dependency, not at the body
    # validator). With the new schema a missing `pharmacy_address` would
    # 422 at the body validator and the 403 path would never run.
    r = client.put(
        "/me/pharmacist-profile",
        headers=h,
        json={"wilaya_codes": ["06"], "pharmacy_address": "anywhere"},
    )
    assert r.status_code == 403, r.text


# -----------------------------------------------------------------------
# PUT /me/pharmacist-profile — pharmacy_address (self-service edit)
# -----------------------------------------------------------------------

class TestPharmacistAddressEdit:
    """Self-service `pharmacy_address` edit (mirrors the registration form
    bounds: 1–300 chars, stripped). PUT = full state, so the body must
    always include both `wilaya_codes` and `pharmacy_address`.
    """

    def test_put_updates_address(self, client, db_session):
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={
                "wilaya_codes": ["19"],
                "pharmacy_address": "5 Avenue de la Republique",
            },
        )
        assert r.status_code == 200, r.text
        assert r.json() == {
            "wilaya_codes": ["19"],
            "pharmacy_address": "5 Avenue de la Republique",
        }
        # Persists across requests.
        r2 = client.get("/me/pharmacist-profile", headers=h)
        assert r2.json()["pharmacy_address"] == "5 Avenue de la Republique"

    def test_put_keeps_address_when_wilaya_only_changes(
        self, client, db_session
    ):
        """Proves the address field is honored, not accidentally blanked
        when the user only edits the wilaya set."""
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        # First save: set a new address.
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["19"], "pharmacy_address": "1 First St"},
        )
        assert r.status_code == 200, r.text
        # Second save: only change the wilaya, send the SAME address.
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["06"], "pharmacy_address": "1 First St"},
        )
        assert r.status_code == 200, r.text
        assert r.json() == {
            "wilaya_codes": ["06"],
            "pharmacy_address": "1 First St",
        }

    def test_put_rejects_empty_address(self, client, db_session):
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["19"], "pharmacy_address": ""},
        )
        assert r.status_code == 422, r.text

    def test_put_rejects_over_300_chars(self, client, db_session):
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["19"], "pharmacy_address": "x" * 301},
        )
        assert r.status_code == 422, r.text

    def test_put_rejects_whitespace_only_address(self, client, db_session):
        """The Pydantic ``mode='before'`` stripper turns ``'   '`` into
        ``''`` BEFORE the .min_length check, so a whitespace-only string
        is rejected by the same 422 path as an empty string.
        """
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["19"], "pharmacy_address": "   "},
        )
        assert r.status_code == 422, r.text

    def test_put_strips_surrounding_whitespace(self, client, db_session):
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={
                "wilaya_codes": ["19"],
                "pharmacy_address": "  5 Avenue de la Republique  ",
            },
        )
        assert r.status_code == 200, r.text
        # Stored without leading/trailing whitespace.
        assert r.json()["pharmacy_address"] == "5 Avenue de la Republique"
        r2 = client.get("/me/pharmacist-profile", headers=h)
        assert r2.json()["pharmacy_address"] == "5 Avenue de la Republique"

    def test_put_accepts_exactly_300_chars(self, client, db_session):
        """The model column is String(300) — the upper bound is
        inclusive, mirroring the registration form's `.max(300)`."""
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["19"], "pharmacy_address": "a" * 300},
        )
        assert r.status_code == 200, r.text
        assert r.json()["pharmacy_address"] == "a" * 300

    def test_put_rejects_missing_address_field(self, client, db_session):
        """Defence-in-depth: an older client that omits the field gets
        a 422 at the body validator (not 500, not a silent 200 that
        blanks the column)."""
        create, login = _helpers(client, db_session)
        ph = create("pharmacist", "auto-")
        _create_pharmacist_profile(db_session, ph, ",19,")
        h = login(_lookup_phone(db_session, "pharmacist"))
        r = client.put(
            "/me/pharmacist-profile",
            headers=h,
            json={"wilaya_codes": ["19"]},
        )
        assert r.status_code == 422, r.text
        # Address unchanged after the failed PUT.
        r2 = client.get("/me/pharmacist-profile", headers=h)
        assert r2.json()["pharmacy_address"] == "123 Test St"
