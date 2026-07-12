"""RBAC / IDOR authorization tests (Phase 14 O8).

Each test logs in as one role and attempts an action reserved for another
role or another owner. Every assertion is a 403/401/404 that WOULD fail if
the corresponding ownership or role check were deleted — closing the H5 gap.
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
            phone = f"0900001{counter['i']:03d}"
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


def _create_request(client, h_patient):
    r = client.post("/requests", headers=h_patient, files=_png(),
                    data={"description": "owned", "wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _latest_phone(db_session, role: str) -> str:
    from app.models.user import User
    u = (
        db_session.query(User)
        .filter(User.role == role)
        .order_by(User.created_at.desc())
        .first()
    )
    assert u is not None, f"no {role} user exists"
    return u.phone


# ----------------------------------------------------------------------
# Patient IDOR: patient B cannot read patient A's request or its responses.
# ----------------------------------------------------------------------

def test_patient_cannot_read_other_patients_request(client, db_session):
    create, login = _helpers(client, db_session)
    pa = create("patient", "auto-")
    pb = create("patient", "auto-")
    ha = login(pa.phone)
    hb = login(pb.phone)
    rid = _create_request(client, ha)
    # Patient B tries to GET patient A's request -> 404 (existence hidden).
    r = client.get(f"/requests/{rid}", headers=hb)
    assert r.status_code in {403, 404}, r.status_code


def test_patient_cannot_list_other_patients_responses(client, db_session):
    create, login = _helpers(client, db_session)
    pa = create("patient", "auto-")
    pb = create("patient", "auto-")
    ha = login(pa.phone)
    hb = login(pb.phone)
    rid = _create_request(client, ha)
    # Patient B tries to list responses on patient A's request.
    r = client.get(f"/responses/request/{rid}", headers=hb)
    assert r.status_code in {403, 404}, r.status_code


def test_patient_cannot_accept_response_on_other_patients_request(client, db_session):
    create, login = _helpers(client, db_session)
    pa = create("patient", "auto-")
    pb = create("patient", "auto-")
    create("pharmacist", "auto-")
    ha = login(pa.phone)
    hb = login(pb.phone)
    hh = login(_latest_phone(db_session, "pharmacist"))
    rid = _create_request(client, ha)
    resp = client.post(f"/requests/{rid}/responses", headers=hh,
                       json={"response_status": "YES"})
    resp_id = resp.json()["id"]
    # Patient B tries to accept a response on patient A's request.
    r = client.post(f"/responses/{resp_id}/accept", headers=hb)
    assert r.status_code in {403, 404}, r.status_code


def test_patient_cannot_accept_other_patients_response(client, db_session):
    """Phase 17 — there is no /requests/{id}/fulfill endpoint anymore; the
    patient accepts via /responses/{id}/accept. Cross-patient attempts must
    403/404 (no existence leak)."""
    create, login = _helpers(client, db_session)
    pa = create("patient", "auto-")
    pb = create("patient", "auto-")
    create("pharmacist", "auto-")
    ha = login(pa.phone)
    hb = login(pb.phone)
    hh = login(_latest_phone(db_session, "pharmacist"))
    rid = _create_request(client, ha)
    resp_id = client.post(f"/requests/{rid}/responses", headers=hh,
                          json={"response_status": "YES"}).json()["id"]
    r = client.post(f"/responses/{resp_id}/accept", headers=hb)
    assert r.status_code in {403, 404}, r.status_code


# ----------------------------------------------------------------------
# Pharmacist boundaries.
# ----------------------------------------------------------------------

def test_non_approved_pharmacist_cannot_submit_response(client, db_session):
    """Phase 16 (M1): a non-approved pharmacist cannot obtain a usable token
    at all — login is denied with the same 401 + generic message as a wrong
    password (no enumeration). The route therefore never sees a pending
    pharmacist's token."""
    from app.models.user import User
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    hp = login(pat.phone)
    rid = _create_request(client, hp)
    # A PENDING pharmacist (not yet approved) is seeded directly.
    pending = create("pharmacist", "auto-", status="pending")
    r_login = client.post("/auth/login", json={
        "phone": pending.phone, "password": "SuperSecret1"
    })
    assert r_login.status_code == 401, r_login.status_code
    assert "access_token" not in r_login.json()
    # And even if a stale token from before demotion were replayed, the route
    # deps still 403. Verify with a forged token (ver matches DB ver=0):
    from app.core.security import create_access_token
    forged = create_access_token(str(pending.id), "pharmacist", token_version=0)
    r = client.post(f"/requests/{rid}/responses",
                    headers={"Authorization": f"Bearer {forged}"},
                    json={"response_status": "YES"})
    assert r.status_code == 403, r.status_code


def test_pharmacist_cannot_approve_pharmacist(client, db_session):
    """Approve is admin-only; a pharmacist must be 403'd."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.pharmacist_profile import PharmacistProfile
    create, login = _helpers(client, db_session)
    me = create("pharmacist", "auto-")  # an approved pharmacist
    hh = login(me.phone)
    # A pending pharmacist target.
    target = User(name="T", phone="0990009901",
                  password_hash=hash_password("SuperSecret1"),
                  role="pharmacist", status="pending", token_version=0)
    db_session.add(target); db_session.flush()
    db_session.add(PharmacistProfile(user_id=target.id, pharmacy_name="X",
                                     pharmacy_address="Y",
                                     proof_document_path="pharmacist_documents/x.pdf"))
    db_session.commit()
    r = client.post(f"/admin/pharmacists/{target.id}/approve", headers=hh)
    assert r.status_code == 403, r.status_code


def test_pharmacist_cannot_view_admin_dashboard(client, db_session):
    create, login = _helpers(client, db_session)
    me = create("pharmacist", "auto-")
    hh = login(me.phone)
    r = client.get("/admin/dashboard", headers=hh)
    assert r.status_code == 403, r.status_code


def test_pharmacist_cannot_list_other_patients_requests(client, db_session):
    """The patient-only /requests/me must 403 a pharmacist."""
    create, login = _helpers(client, db_session)
    me = create("pharmacist", "auto-")
    hh = login(me.phone)
    r = client.get("/requests/me", headers=hh)
    assert r.status_code == 403, r.status_code


# ----------------------------------------------------------------------
# Patient attempting admin routes.
# ----------------------------------------------------------------------

def test_patient_cannot_access_admin_endpoints(client, db_session):
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    hp = login(pat.phone)
    for path in ("/admin/dashboard", "/admin/users", "/admin/audit-logs",
                 "/admin/pharmacists/pending"):
        r = client.get(path, headers=hp)
        assert r.status_code == 403, f"{path} returned {r.status_code}"


def test_patient_cannot_suspend_users(client, db_session):
    create, login = _helpers(client, db_session)
    me = create("patient", "auto-")
    target = create("patient", "auto-")
    hp = login(me.phone)
    r = client.post(f"/admin/users/{target.id}/suspend", headers=hp)
    assert r.status_code == 403, r.status_code


# ----------------------------------------------------------------------
# Unauthenticated access.
# ----------------------------------------------------------------------

def test_unauthenticated_cannot_access_protected_routes(client):
    """No token -> 401 on every protected endpoint."""
    for method, path in [
        ("GET", "/requests/me"),
        ("GET", "/admin/dashboard"),
        ("GET", "/notifications"),
        ("GET", "/dashboard/patient"),
        ("POST", "/auth/logout-all"),
    ]:
        r = client.request(method, path)
        assert r.status_code == 401, f"{method} {path} returned {r.status_code}"


# ----------------------------------------------------------------------
# Admin still subject to ownership where it applies (image endpoint).
# ----------------------------------------------------------------------

def test_admin_cannot_be_patient_on_image_endpoint(client, db_session):
    """The /requests/{id}/image route denies non-patient-non-pharmacist roles
    (admin is neither) -> 403, proving the role matrix is explicit, not
    'admin can do everything'."""
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    adm = create("admin", "auto-")
    hp = login(pat.phone)
    ha = login(adm.phone)
    rid = _create_request(client, hp)
    r = client.get(f"/requests/{rid}/image", headers=ha)
    assert r.status_code == 403, r.status_code


# ----------------------------------------------------------------------
# Pharmacy-perk endpoints: only admin may access.
# ----------------------------------------------------------------------

def test_patient_cannot_grant_phone_perk(client, db_session):
    create, login = _helpers(client, db_session)
    me = create("patient", "auto-")
    ph = create("pharmacist", "auto-")
    hp = login(me.phone)
    r = client.post(f"/admin/pharmacies/{ph.id}/phone-perk", headers=hp)
    assert r.status_code == 403, r.status_code


def test_pharmacist_cannot_revoke_phone_perk(client, db_session):
    create, login = _helpers(client, db_session)
    me = create("pharmacist", "auto-")
    target = create("pharmacist", "auto-")
    hh = login(me.phone)
    r = client.delete(f"/admin/pharmacies/{target.id}/phone-perk", headers=hh)
    assert r.status_code == 403, r.status_code


def test_patient_cannot_list_pharmacies(client, db_session):
    create, login = _helpers(client, db_session)
    pat = create("patient", "auto-")
    hp = login(pat.phone)
    r = client.get("/admin/pharmacies", headers=hp)
    assert r.status_code == 403, r.status_code
