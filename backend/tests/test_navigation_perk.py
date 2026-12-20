"""Navigation perk tests (Phase F9.4).

Covers the per-pharmacy ``navigation_perk_granted`` flag:
  * ``POST /admin/pharmacies/{id}/navigation-perk`` — grant
  * ``DELETE /admin/pharmacies/{id}/navigation-perk`` — revoke
  * ``GET /admin/pharmacies?navigationPerk=true|false`` — filter
  * ``GET /requests/{id}/responses`` — patient sees the flag on YES
    responses only (privacy: NO responses carry ``None``)
  * Default state is False for legacy rows
  * Idempotent: a second grant on an already-granted perk is a no-op
    (no audit, no commit, no cache bust)
"""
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
        phone="0990004600",
        password_hash=hash_password("SuperSecret1"),
        role="admin",
        status="active",
        token_version=0,
    )
    db_session.add(u)
    db_session.commit()
    db_session.refresh(u)
    r = client.post(
        "/auth/login", json={"phone": "0990004600", "password": "SuperSecret1"}
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


# -----------------------------------------------------------------------
# listing + default state
# -----------------------------------------------------------------------

def test_navigation_perk_defaults_to_false(client, db_session):
    """A newly registered pharmacist has navigation_perk_granted=False."""
    create, _ = _helpers(client, db_session)
    create("pharmacist", "auto-")
    from app.models.user import User

    db_session.expire_all()
    pharm = (
        db_session.query(User)
        .filter(User.role == "pharmacist")
        .order_by(User.created_at.desc())
        .first()
    )
    _create_pharmacist_profile(db_session, pharm)
    ha = _admin_headers(client, db_session)
    r = client.get("/admin/pharmacies", headers=ha)
    assert r.status_code == 200
    body = r.json()
    target = next(p for p in body if p["user_id"] == str(pharm.id))
    assert target["navigation_perk_granted"] is False


def test_list_pharmacies_filter_navigation_perk_granted(client, db_session):
    """Filtering by navigationPerk=true returns only granted pharmacies."""
    create, _ = _helpers(client, db_session)
    p1 = create("pharmacist", "auto-")
    p2 = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, p1, address="A")
    _create_pharmacist_profile(db_session, p2, address="B")
    # Grant only p2
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{p2.id}/navigation-perk", headers=ha)
    r = client.get("/admin/pharmacies?navigationPerk=true", headers=ha)
    assert r.status_code == 200
    body = r.json()
    assert len(body) == 1
    assert body[0]["user_id"] == str(p2.id)
    assert body[0]["navigation_perk_granted"] is True


def test_list_pharmacies_filter_navigation_perk_revoked(client, db_session):
    create, _ = _helpers(client, db_session)
    p1 = create("pharmacist", "auto-")
    p2 = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, p1, address="A")
    _create_pharmacist_profile(db_session, p2, address="B")
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{p2.id}/navigation-perk", headers=ha)
    r = client.get("/admin/pharmacies?navigationPerk=false", headers=ha)
    assert r.status_code == 200
    body = r.json()
    ids = [p["user_id"] for p in body]
    assert str(p1.id) in ids
    assert str(p2.id) not in ids


# -----------------------------------------------------------------------
# grant / revoke
# -----------------------------------------------------------------------

def test_grant_navigation_perk_sets_flag(client, db_session):
    create, _ = _helpers(client, db_session)
    p = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, p)
    ha = _admin_headers(client, db_session)
    r = client.post(f"/admin/pharmacies/{p.id}/navigation-perk", headers=ha)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["navigation_perk_granted"] is True
    assert body["phone_perk_granted"] is False  # other perk untouched
    assert "navigation perk" in body["message"].lower()


def test_grant_navigation_perk_idempotent_no_second_audit(
    client, db_session
):
    """A second grant on an already-granted perk is a no-op (no audit row)."""
    from app.models.audit_log import AuditLog

    create, _ = _helpers(client, db_session)
    p = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, p)
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{p.id}/navigation-perk", headers=ha)
    # Second grant
    r = client.post(f"/admin/pharmacies/{p.id}/navigation-perk", headers=ha)
    assert r.status_code == 200
    db_session.expire_all()
    rows = (
        db_session.query(AuditLog)
        .filter(AuditLog.action == "navigation_perk_granted")
        .all()
    )
    assert len(rows) == 1


def test_revoke_navigation_perk_clears_flag(client, db_session):
    create, _ = _helpers(client, db_session)
    p = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, p)
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{p.id}/navigation-perk", headers=ha)
    r = client.delete(f"/admin/pharmacies/{p.id}/navigation-perk", headers=ha)
    assert r.status_code == 200
    body = r.json()
    assert body["navigation_perk_granted"] is False
    assert "navigation perk" in body["message"].lower()


def test_grant_navigation_perk_404_for_unknown_user(client, db_session):
    ha = _admin_headers(client, db_session)
    r = client.post(
        f"/admin/pharmacies/{uuid.uuid4()}/navigation-perk", headers=ha
    )
    assert r.status_code == 404


def test_grant_navigation_perk_400_for_non_pharmacist(client, db_session):
    create, _ = _helpers(client, db_session)
    pat = create("patient", "auto-")
    ha = _admin_headers(client, db_session)
    r = client.post(
        f"/admin/pharmacies/{pat.id}/navigation-perk", headers=ha
    )
    assert r.status_code == 400


# -----------------------------------------------------------------------
# patient-side DTO
# -----------------------------------------------------------------------

def test_patient_response_includes_navigation_perk_on_yes(client, db_session):
    """A YES response from a perked pharmacy carries navigation_perk_granted=true."""
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm, address="Pharmacy Address 123")
    # Grant the perk
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{pharm.id}/navigation-perk", headers=ha)
    # Patient creates a request in wilaya 19
    hp = login(pat.phone)
    r = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"description": "x", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    # Pharmacist responds YES
    hph = login(pharm.phone)
    r2 = client.post(
        f"/requests/{rid}/responses",
        headers=hph,
        json={"response_status": "YES"},
    )
    assert r2.status_code == 201, r2.text
    # Patient fetches the responses
    r3 = client.get(f"/my-requests/{rid}/responses", headers=hp)
    assert r3.status_code == 200, r3.text
    body = r3.json()
    assert len(body["responses"]) == 1
    item = body["responses"][0]
    assert item["response_status"] == "YES"
    assert item["navigation_perk_granted"] is True
    assert item["pharmacy_name"] == "Test Pharmacy"
    assert item["pharmacy_address"] == "Pharmacy Address 123"


def test_patient_response_navigation_perk_none_for_no(client, db_session):
    """A NO response carries navigation_perk_granted=None (privacy)."""
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    # Grant the perk
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{pharm.id}/navigation-perk", headers=ha)
    # Patient creates a request
    hp = login(pat.phone)
    r = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"description": "x", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    # Pharmacist responds NO
    hph = login(pharm.phone)
    r2 = client.post(
        f"/requests/{rid}/responses",
        headers=hph,
        json={"response_status": "NO"},
    )
    assert r2.status_code == 201, r2.text
    # Patient fetches the responses
    r3 = client.get(f"/my-requests/{rid}/responses", headers=hp)
    assert r3.status_code == 200
    item = r3.json()["responses"][0]
    assert item["response_status"] == "NO"
    assert item["navigation_perk_granted"] is None
    assert item["pharmacy_name"] is None
    assert item["pharmacy_address"] is None


def test_patient_response_navigation_perk_false_when_not_granted(
    client, db_session
):
    """A YES response from a non-perked pharmacy carries navigation_perk_granted=False."""
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    pharm = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, pharm)
    hp = login(pat.phone)
    r = client.post(
        "/requests",
        headers=hp,
        files=_png(),
        data={"description": "x", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201
    rid = r.json()["id"]
    hph = login(pharm.phone)
    client.post(
        f"/requests/{rid}/responses",
        headers=hph,
        json={"response_status": "YES"},
    )
    r3 = client.get(f"/my-requests/{rid}/responses", headers=hp)
    assert r3.status_code == 200
    item = r3.json()["responses"][0]
    assert item["navigation_perk_granted"] is False


# -----------------------------------------------------------------------
# independence from phone perk
# -----------------------------------------------------------------------

def test_navigation_perk_independent_from_phone_perk(client, db_session):
    """Granting the navigation perk does not flip the phone perk."""
    create, _ = _helpers(client, db_session)
    p = create("pharmacist", "auto-")
    _create_pharmacist_profile(db_session, p)
    ha = _admin_headers(client, db_session)
    client.post(f"/admin/pharmacies/{p.id}/phone-perk", headers=ha)
    client.post(f"/admin/pharmacies/{p.id}/navigation-perk", headers=ha)
    r = client.get("/admin/pharmacies", headers=ha)
    target = next(x for x in r.json() if x["user_id"] == str(p.id))
    assert target["phone_perk_granted"] is True
    assert target["navigation_perk_granted"] is True
    # Revoke phone; navigation should stay
    client.delete(f"/admin/pharmacies/{p.id}/phone-perk", headers=ha)
    r2 = client.get("/admin/pharmacies", headers=ha)
    target2 = next(x for x in r2.json() if x["user_id"] == str(p.id))
    assert target2["phone_perk_granted"] is False
    assert target2["navigation_perk_granted"] is True
