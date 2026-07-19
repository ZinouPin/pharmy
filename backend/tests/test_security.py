"""Security tests: path traversal, invalid JWT, token invalidation, lockout."""
import io

from app.core.security import create_access_token, hash_refresh_token
from app.models.user import User
from app.models.medication_request import MedicationRequest


def _png():
    return {"image": ("x.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200), "image/png")}


def _helpers(client, db_session):
    from app.core.security import hash_password

    counter = {"i": 0}

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0900004{counter['i']:03d}"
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


# --- path traversal -----------------------------------------------------

def test_image_endpoint_rejects_traversal_in_persisted_path(client, db_session):
    """A request whose image_path was tampered to a traversal sequence must 404,
    not serve an arbitrary file (defence in depth in _resolve_within_upload_dir)."""
    import uuid as _uuid
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    h = login(patient.phone)
    rid = client.post("/requests", headers=h, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    req = db_session.get(MedicationRequest, _uuid.UUID(rid))
    req.image_path = "../../../../etc/passwd"
    db_session.commit()
    r = client.get(f"/requests/{rid}/image", headers=h)
    assert r.status_code == 404


def test_admin_document_endpoint_rejects_traversal(client, db_session):
    """Same defence for the pharmacist proof-document endpoint."""
    create, login = _helpers(client, db_session)
    admin = create("admin", "auto-")
    ha = login(admin.phone)
    from app.models.pharmacist_profile import PharmacistProfile
    pharm = create("pharmacist", "auto-")
    prof = PharmacistProfile(user_id=pharm.id, pharmacy_name="X", pharmacy_address="Y",
                             proof_document_path="../../../../etc/passwd")
    db_session.add(prof); db_session.commit()
    r = client.get(f"/admin/pharmacists/{pharm.id}/document", headers=ha)
    assert r.status_code == 404


# --- pharmacist image scope (privacy) -----------------------------------

def _pharmacist_with_wilayas(db_session, *wilaya_codes):
    """Create an approved pharmacist whose wilaya targeting set is the given codes."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.pharmacist_profile import PharmacistProfile
    from app.core.algeria import codes_to_csv
    counter = getattr(_pharmacist_with_wilayas, "_c", 0) + 1
    _pharmacist_with_wilayas._c = counter
    u = User(
        name="Pharm",
        phone=f"0900007{counter:03d}",
        password_hash=hash_password("SuperSecret1"),
        role="pharmacist",
        status="approved",
        token_version=0,
    )
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    prof = PharmacistProfile(
        user_id=u.id,
        pharmacy_name="Pharmacy",
        pharmacy_address="Addr",
        proof_document_path="x.pdf",
        wilaya_codes=codes_to_csv(list(wilaya_codes)),
    )
    db_session.add(prof); db_session.commit()
    return u


def test_pharmacist_cannot_view_image_of_out_of_scope_request(client, db_session):
    """An approved pharmacist must NOT be able to fetch the prescription image of
    a request outside their wilaya targeting set (and that they haven't responded
    to). Previously any approved pharmacist could read any request's image by
    guessing the UUID, defeating the wilaya-scoped feed."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    hp = login(patient.phone)
    # Patient targets wilaya 19 (Setif) for the request.
    rid = client.post(
        "/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}
    ).json()["id"]
    # A pharmacist who targets ONLY wilaya 31 (Oran) — no overlap, no response.
    pharm = _pharmacist_with_wilayas(db_session, "31")
    hh = login(pharm.phone)
    r = client.get(f"/requests/{rid}/image", headers=hh)
    # Must be 404 (existence hidden) — NOT 200.
    assert r.status_code == 404, r.text


def test_pharmacist_can_view_image_of_request_they_responded_to(client, db_session):
    """Conversely, a pharmacist who responded to a request may view its image,
    even if their wilaya set no longer overlaps (history path)."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    hp = login(patient.phone)
    rid = client.post(
        "/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}
    ).json()["id"]
    # Pharmacist targets 19, responds, then we change their targeting to 31.
    pharm = _pharmacist_with_wilayas(db_session, "19")
    hh = login(pharm.phone)
    client.post(
        f"/requests/{rid}/responses", headers=hh, json={"response_status": "YES"}
    )
    # Now move the pharmacist out of scope (wilaya 31 only).
    from app.models.pharmacist_profile import PharmacistProfile
    from app.core.algeria import codes_to_csv
    prof = db_session.query(PharmacistProfile).filter_by(user_id=pharm.id).one()
    prof.wilaya_codes = codes_to_csv(["31"])
    db_session.commit()
    # They can STILL view the image because they have a response on it.
    r = client.get(f"/requests/{rid}/image", headers=hh)
    assert r.status_code == 200, r.text


def test_pharmacist_can_view_image_of_in_scope_active_request(client, db_session):
    """A pharmacist whose wilaya overlaps an active request may view its image."""
    create, login = _helpers(client, db_session)
    patient = create("patient", "auto-")
    hp = login(patient.phone)
    rid = client.post(
        "/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}
    ).json()["id"]
    pharm = _pharmacist_with_wilayas(db_session, "19")
    hh = login(pharm.phone)
    r = client.get(f"/requests/{rid}/image", headers=hh)
    assert r.status_code == 200, r.text


# --- invalid JWT --------------------------------------------------------

def test_invalid_jwt_rejected(client):
    r = client.get("/requests/me", headers={"Authorization": "Bearer not.a.jwt"})
    assert r.status_code == 401


def test_token_with_wrong_secret_rejected(client, db_session):
    create, _ = _helpers(client, db_session)
    user = create("patient", "auto-")
    from jose import jwt as _jwt
    from app.core.config import settings
    bad = _jwt.encode(
        {"sub": str(user.id), "role": "patient", "ver": 0,
         "exp": 9999999999, "iat": 0},
        settings.JWT_SECRET_KEY + "x",
        algorithm=settings.JWT_ALGORITHM,
    )
    r = client.get("/requests/me", headers={"Authorization": f"Bearer {bad}"})
    assert r.status_code == 401


def test_token_for_deleted_user_rejected(client, db_session):
    create, _ = _helpers(client, db_session)
    user = create("patient", "auto-")
    token = create_access_token(str(user.id), "patient", token_version=0)
    db_session.delete(user); db_session.commit()
    r = client.get("/requests/me", headers={"Authorization": f"Bearer {token}"})
    assert r.status_code == 401


# --- token invalidation (Objective 6) -----------------------------------

def test_logout_all_invalidates_existing_token(client, db_session):
    create, login = _helpers(client, db_session)
    user = create("patient", "auto-")
    h = login(user.phone)
    assert client.get("/requests/me", headers=h).status_code == 200
    r = client.post("/auth/logout-all", headers=h)
    assert r.status_code == 200
    r2 = client.get("/requests/me", headers=h)
    assert r2.status_code == 401


def test_suspend_invalidates_existing_token(client, db_session):
    create, login = _helpers(client, db_session)
    admin = create("admin", "auto-")
    patient = create("patient", "auto-")
    hp = login(patient.phone)
    ha = login(admin.phone)
    assert client.get("/requests/me", headers=hp).status_code == 200
    assert client.post(f"/admin/users/{patient.id}/suspend", headers=ha).status_code == 200
    assert client.get("/requests/me", headers=hp).status_code == 401


def test_old_token_version_rejected(client, db_session):
    """A token minted with ver=0 is rejected after the DB ver moves to 1."""
    create, login = _helpers(client, db_session)
    user = create("patient", "auto-")
    old_token = create_access_token(str(user.id), "patient", token_version=0)
    h_old = {"Authorization": f"Bearer {old_token}"}
    assert client.get("/requests/me", headers=h_old).status_code == 200
    user.token_version = 1
    db_session.commit()
    assert client.get("/requests/me", headers=h_old).status_code == 401


# --- login lockout (Objective 2) ----------------------------------------

def test_repeated_failed_logins_lock_account(client, db_session):
    create, _ = _helpers(client, db_session)
    pat = create("patient", "auto-")
    phone = pat.phone
    for i in range(3):
        r = client.post("/auth/login",
                        json={"phone": phone, "password": "Wrong1"},
                        headers={"x-forwarded-for": f"10.0.0.{i}"})
        assert r.status_code == 401
    r = client.post("/auth/login",
                    json={"phone": phone, "password": "SuperSecret1"},
                    headers={"x-forwarded-for": "10.0.0.99"})
    assert r.status_code == 423


def test_audit_rows_created_for_login_events(client, db_session):
    from app.models.audit_log import AuditLog
    create, _ = _helpers(client, db_session)
    pat = create("patient", "auto-")
    phone = pat.phone
    client.post("/auth/login", json={"phone": phone, "password": "wrong"},
                headers={"x-forwarded-for": "1.2.3.4"})
    client.post("/auth/login", json={"phone": phone, "password": "SuperSecret1"},
                headers={"x-forwarded-for": "1.2.3.4"})
    actions = {row.action for row in db_session.query(AuditLog).all()}
    assert "login_failed" in actions
    assert "login_success" in actions


def test_jwt_secret_validation_rejects_insecure_secrets():
    from app.core.config import validate_jwt_secret, SettingsError
    for bad in ["", "change_me", "secret", "short"]:
        try:
            validate_jwt_secret(bad)
            assert False, f"expected rejection for {bad!r}"
        except SettingsError:
            pass
    validate_jwt_secret("a" * 48)


# --- auth-state enforcement on the DB (cache-miss) path ------------------

def test_inactive_patient_rejected_on_cache_miss_path(client, db_session):
    """Regression: an inactive patient must be rejected (403) when their
    auth-info is NOT cached — the DB lookup path in get_current_user.

    The original bug nested the ``if reason == "inactive"`` block inside the
    ``if reason == "suspended"`` block on the DB path (deps.py), so an
    inactive patient with a cold cache authenticated successfully. The cache
    hit path masked it for already-cached users. This pins the slow path.
    """
    from app.core.security import hash_password
    from app.services.cache_service import cache

    create, _ = _helpers(client, db_session)
    # Create a patient and then flip status to a non-active value that is
    # not "suspended" (so the suspended branch does not short-circuit).
    patient = User(
        name="Patient",
        phone="0900008800",
        password_hash=hash_password("SuperSecret1"),
        role="patient",
        status="active",
        token_version=0,
    )
    db_session.add(patient); db_session.commit(); db_session.refresh(patient)

    # Mint a valid token directly (login flow is orthogonal here — we are
    # testing the per-request dependency, not the login endpoint).
    token = create_access_token(str(patient.id), "patient", token_version=0)
    headers = {"Authorization": f"Bearer {token}"}

    # Active patient: baseline, request succeeds (auth passes).
    cache.delete_user_auth(str(patient.id))  # force cold cache / DB path
    r = client.get("/me/patient-profile", headers=headers)
    assert r.status_code != 401, r.text  # authenticated (200 or 404 list)

    # Flip to a non-active, non-suspended status and clear the cache so the
    # next request hits the DB path (the buggy branch).
    patient.status = "inactive"
    db_session.commit()
    cache.delete_user_auth(str(patient.id))

    r2 = client.get("/me/patient-profile", headers=headers)
    assert r2.status_code == 403, r2.text  # MUST be blocked


# --- refresh-token pepper decoupling (L1) ---

def test_rotating_jwt_secret_does_not_invalidate_refresh_hashes():
    """Refresh-token hash must NOT depend on JWT_SECRET_KEY when a dedicated
    REFRESH_TOKEN_PEPPER is set."""
    from app.core.config import settings

    token = "phr_test12345"
    pepper = "a" * 48
    secret_a = "x" * 48
    secret_b = "y" * 48

    # Simulate setting the dedicated pepper + a JWT secret.
    _old_pepper = settings.REFRESH_TOKEN_PEPPER
    _old_jwt = settings.JWT_SECRET_KEY
    try:
        settings.REFRESH_TOKEN_PEPPER = pepper
        settings.JWT_SECRET_KEY = secret_a
        hash_a = hash_refresh_token(token)
        settings.JWT_SECRET_KEY = secret_b
        hash_b = hash_refresh_token(token)
    finally:
        settings.REFRESH_TOKEN_PEPPER = _old_pepper
        settings.JWT_SECRET_KEY = _old_jwt

    assert hash_a == hash_b, (
        "Changing JWT_SECRET_KEY must not change the refresh-token hash "
        "when REFRESH_TOKEN_PEPPER is set."
    )


def test_rotating_refresh_pepper_invalidates_refresh_hashes():
    """Changing REFRESH_TOKEN_PEPPER must produce a different hash for the
    same token — this is the documented force-logout-all mechanism."""
    from app.core.config import settings

    token = "phr_test12345"
    pepper_a = "a" * 48
    pepper_b = "b" * 48

    _old_pepper = settings.REFRESH_TOKEN_PEPPER
    _old_jwt = settings.JWT_SECRET_KEY
    try:
        settings.JWT_SECRET_KEY = "x" * 48  # keep the JWT secret stable
        settings.REFRESH_TOKEN_PEPPER = pepper_a
        hash_a = hash_refresh_token(token)
        settings.REFRESH_TOKEN_PEPPER = pepper_b
        hash_b = hash_refresh_token(token)
    finally:
        settings.REFRESH_TOKEN_PEPPER = _old_pepper
        settings.JWT_SECRET_KEY = _old_jwt

    assert hash_a != hash_b, (
        "Changing REFRESH_TOKEN_PEPPER must produce a different hash."
    )


def test_refresh_pepper_falls_back_to_jwt_secret_when_empty():
    """When REFRESH_TOKEN_PEPPER is empty, hash_refresh_token must fall back
    to JWT_SECRET_KEY (compatibility / dev convenience)."""
    from app.core.config import settings

    token = "phr_test12345"
    secret = "m" * 48

    _old_pepper = settings.REFRESH_TOKEN_PEPPER
    _old_jwt = settings.JWT_SECRET_KEY
    try:
        settings.REFRESH_TOKEN_PEPPER = ""
        settings.JWT_SECRET_KEY = secret
        fallback_hash = hash_refresh_token(token)

        # What we expect: SHA-256(token + JWT_SECRET_KEY)
        import hashlib
        expected = hashlib.sha256((token + secret).encode("utf-8")).hexdigest()
    finally:
        settings.REFRESH_TOKEN_PEPPER = _old_pepper
        settings.JWT_SECRET_KEY = _old_jwt

    assert fallback_hash == expected, (
        "hash_refresh_token must fall back to JWT_SECRET_KEY when "
        "REFRESH_TOKEN_PEPPER is empty."
    )


