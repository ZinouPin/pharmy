"""Admin tests: approve/reject pharmacist, suspend/reactivate user."""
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
            phone = f"0900002{counter['i']:03d}"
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


def _register_pending_pharmacist(db_session, phone):
    """Register a pharmacist the same way the public endpoint does."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.pharmacist_profile import PharmacistProfile
    u = User(name="Pharm", phone=phone, password_hash=hash_password("SuperSecret1"),
             role="pharmacist", status="pending", token_version=0)
    db_session.add(u); db_session.flush()
    prof = PharmacistProfile(user_id=u.id, pharmacy_name="X", pharmacy_address="Y",
                             proof_document_path="pharmacist_documents/x.pdf")
    db_session.add(prof); db_session.commit(); db_session.refresh(u)
    return u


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


def test_admin_approve_pharmacist(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990003001")
    r = client.post(f"/admin/pharmacists/{pharm.id}/approve", headers=ha)
    assert r.status_code == 200, r.text
    db_session.expire_all()
    from app.models.user import User
    assert db_session.get(User, pharm.id).status == "approved"


def test_admin_reject_pharmacist(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990003002")
    r = client.post(f"/admin/pharmacists/{pharm.id}/reject", headers=ha)
    assert r.status_code == 200, r.text
    db_session.expire_all()
    from app.models.user import User
    assert db_session.get(User, pharm.id).status == "rejected"


def test_admin_suspend_and_reactivate_user(client, db_session):
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    patient = create("patient", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    # suspend
    r = client.post(f"/admin/users/{patient.id}/suspend", headers=ha)
    assert r.status_code == 200, r.text
    db_session.expire_all()
    from app.models.user import User
    assert db_session.get(User, patient.id).status == "suspended"
    # reactivate (patient -> active)
    r2 = client.post(f"/admin/users/{patient.id}/reactivate", headers=ha)
    assert r2.status_code == 200, r2.text
    db_session.expire_all()
    assert db_session.get(User, patient.id).status == "active"


def test_admin_cannot_suspend_self(client, db_session):
    create, login = _helpers(client, db_session)
    admin = create("admin", "auto-")
    ha = login(admin.phone)
    r = client.post(f"/admin/users/{admin.id}/suspend", headers=ha)
    assert r.status_code == 400


# -------------------------------------------------------------------
# ENG-007: Atomic approve (TOCTOU elimination)
# -------------------------------------------------------------------

def test_approve_already_approved(client, db_session):
    """Approving an already-approved pharmacist yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990003003")
    r1 = client.post(f"/admin/pharmacists/{pharm.id}/approve", headers=ha)
    assert r1.status_code == 200, r1.text
    r2 = client.post(f"/admin/pharmacists/{pharm.id}/approve", headers=ha)
    assert r2.status_code == 400, r2.text
    assert "already approved" in r2.json()["detail"].lower()


def test_approve_suspended_pharmacist(client, db_session):
    """Approving a suspended pharmacist yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990003004")
    pharm.status = "suspended"
    db_session.commit()
    db_session.expire_all()
    r = client.post(f"/admin/pharmacists/{pharm.id}/approve", headers=ha)
    assert r.status_code == 400, r.text
    assert "suspended" in r.json()["detail"].lower()


def test_approve_rejected_pharmacist(client, db_session):
    """Approving a rejected pharmacist yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990003005")
    pharm.status = "rejected"
    db_session.commit()
    db_session.expire_all()
    r = client.post(f"/admin/pharmacists/{pharm.id}/approve", headers=ha)
    assert r.status_code == 400, r.text
    assert "rejected" in r.json()["detail"].lower()


def test_approve_not_pharmacist(client, db_session):
    """Approving a non-pharmacist user yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    patient = create("patient", "auto-")
    r = client.post(f"/admin/pharmacists/{patient.id}/approve", headers=ha)
    assert r.status_code == 400, r.text
    assert "not a pharmacist" in r.json()["detail"].lower()


def test_approve_not_found(client, db_session):
    """Approving a non-existent user yields 404."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    r = client.post(
        "/admin/pharmacists/00000000-0000-0000-0000-000000000000/approve",
        headers=ha,
    )
    assert r.status_code == 404, r.text


def test_approve_bad_uuid(client, db_session):
    """Approving with an invalid UUID yields 404."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    r = client.post("/admin/pharmacists/not-a-uuid/approve", headers=ha)
    assert r.status_code == 404, r.text


# -------------------------------------------------------------------
# Concurrent approve — deterministic interleaving (ENG-007)
# -------------------------------------------------------------------

def _new_session(db_session):
    """A fresh session on the test engine."""
    from sqlalchemy.orm import sessionmaker
    return sessionmaker(bind=db_session.bind, autoflush=False, autocommit=False)()


def test_approve_concurrent_only_one_wins(db_session):
    """Two concurrent approval requests: exactly one succeeds."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.audit_log import AuditLog
    from app.models.notification import Notification
    from app.services.admin_service import AdminService

    admin = User(
        name="Admin", phone="0990004001",
        password_hash=hash_password("x"), role="admin",
        status="active", token_version=0,
    )
    pharm = User(
        name="Pharm", phone="0990004002",
        password_hash=hash_password("x"), role="pharmacist",
        status="pending", token_version=0,
    )
    db_session.add_all([admin, pharm])
    db_session.commit()
    db_session.refresh(admin)
    db_session.refresh(pharm)

    sa = _new_session(db_session)
    sb = _new_session(db_session)
    svc_a = AdminService(sa)
    svc_b = AdminService(sb)

    actor_a = sa.get(User, admin.id)
    actor_b = sb.get(User, admin.id)
    pharm_a = sa.get(User, pharm.id)
    pharm_b = sb.get(User, pharm.id)
    assert pharm_a.status == "pending"
    assert pharm_b.status == "pending"

    outcomes = {}
    try:
        svc_a.approve_pharmacist(str(pharm.id), actor_a)
        outcomes["a"] = "ok"
    except Exception as e:
        outcomes["a"] = ("err", getattr(e, "status_code", type(e).__name__))
    try:
        svc_b.approve_pharmacist(str(pharm.id), actor_b)
        outcomes["b"] = "ok"
    except Exception as e:
        outcomes["b"] = ("err", getattr(e, "status_code", type(e).__name__))
    sa.close()
    sb.close()

    oks = [k for k, v in outcomes.items() if v == "ok"]
    errs = [k for k, v in outcomes.items() if v != "ok"]
    assert len(oks) == 1, f"expected exactly one success, got {outcomes}"
    assert len(errs) == 1, f"expected exactly one conflict, got {outcomes}"
    assert outcomes[errs[0]][1] == 400, outcomes

    db_session.expire_all()
    final = db_session.get(User, pharm.id)
    assert final.status == "approved"

    audits = db_session.query(AuditLog).filter(
        AuditLog.action == "pharmacist_approved",
    ).all()
    assert len(audits) == 1, f"expected 1 audit log, got {len(audits)}"

    notifs = db_session.query(Notification).filter(
        Notification.user_id == pharm.id,
    ).all()
    assert len(notifs) == 1, f"expected 1 notification, got {len(notifs)}"

    db_session.query(AuditLog).filter(
        AuditLog.action == "pharmacist_approved",
    ).delete()
    db_session.query(Notification).filter(
        Notification.user_id == pharm.id,
    ).delete()
    db_session.delete(pharm)
    db_session.delete(admin)
    db_session.commit()


# -------------------------------------------------------------------
# ENG-008: Atomic reject (TOCTOU elimination)
# -------------------------------------------------------------------

def test_reject_already_rejected(client, db_session):
    """Rejecting an already-rejected pharmacist yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990004003")
    r1 = client.post(f"/admin/pharmacists/{pharm.id}/reject", headers=ha)
    assert r1.status_code == 200, r1.text
    r2 = client.post(f"/admin/pharmacists/{pharm.id}/reject", headers=ha)
    assert r2.status_code == 400, r2.text
    assert "already rejected" in r2.json()["detail"].lower()


def test_reject_already_approved(client, db_session):
    """Rejecting an already-approved pharmacist yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990004004")
    pharm.status = "approved"
    db_session.commit()
    db_session.expire_all()
    r = client.post(f"/admin/pharmacists/{pharm.id}/reject", headers=ha)
    assert r.status_code == 400, r.text
    assert "approved" in r.json()["detail"].lower()


def test_reject_suspended_pharmacist(client, db_session):
    """Rejecting a suspended pharmacist yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    pharm = _register_pending_pharmacist(db_session, "0990004005")
    pharm.status = "suspended"
    db_session.commit()
    db_session.expire_all()
    r = client.post(f"/admin/pharmacists/{pharm.id}/reject", headers=ha)
    assert r.status_code == 400, r.text
    assert "suspended" in r.json()["detail"].lower()


def test_reject_not_pharmacist(client, db_session):
    """Rejecting a non-pharmacist user yields 400."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    patient = create("patient", "auto-")
    r = client.post(f"/admin/pharmacists/{patient.id}/reject", headers=ha)
    assert r.status_code == 400, r.text
    assert "not a pharmacist" in r.json()["detail"].lower()


def test_reject_not_found(client, db_session):
    """Rejecting a non-existent user yields 404."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    r = client.post(
        "/admin/pharmacists/00000000-0000-0000-0000-000000000000/reject",
        headers=ha,
    )
    assert r.status_code == 404, r.text


def test_reject_bad_uuid(client, db_session):
    """Rejecting with an invalid UUID yields 404."""
    create, login = _helpers(client, db_session)
    create("admin", "auto-")
    ha = login(_latest_phone(db_session, "admin"))
    r = client.post("/admin/pharmacists/not-a-uuid/reject", headers=ha)
    assert r.status_code == 404, r.text


def test_reject_concurrent_only_one_wins(db_session):
    """Two concurrent rejection requests: exactly one succeeds."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.models.audit_log import AuditLog
    from app.models.notification import Notification
    from app.services.admin_service import AdminService

    admin = User(
        name="Admin", phone="0990005001",
        password_hash=hash_password("x"), role="admin",
        status="active", token_version=0,
    )
    pharm = User(
        name="Pharm", phone="0990005002",
        password_hash=hash_password("x"), role="pharmacist",
        status="pending", token_version=0,
    )
    db_session.add_all([admin, pharm])
    db_session.commit()
    db_session.refresh(admin)
    db_session.refresh(pharm)

    sa = _new_session(db_session)
    sb = _new_session(db_session)
    svc_a = AdminService(sa)
    svc_b = AdminService(sb)

    actor_a = sa.get(User, admin.id)
    actor_b = sb.get(User, admin.id)
    pharm_a = sa.get(User, pharm.id)
    pharm_b = sb.get(User, pharm.id)
    assert pharm_a.status == "pending"
    assert pharm_b.status == "pending"

    outcomes = {}
    try:
        svc_a.reject_pharmacist(str(pharm.id), actor_a)
        outcomes["a"] = "ok"
    except Exception as e:
        outcomes["a"] = ("err", getattr(e, "status_code", type(e).__name__))
    try:
        svc_b.reject_pharmacist(str(pharm.id), actor_b)
        outcomes["b"] = "ok"
    except Exception as e:
        outcomes["b"] = ("err", getattr(e, "status_code", type(e).__name__))
    sa.close()
    sb.close()

    oks = [k for k, v in outcomes.items() if v == "ok"]
    errs = [k for k, v in outcomes.items() if v != "ok"]
    assert len(oks) == 1, f"expected exactly one success, got {outcomes}"
    assert len(errs) == 1, f"expected exactly one conflict, got {outcomes}"
    assert outcomes[errs[0]][1] == 400, outcomes

    db_session.expire_all()
    final = db_session.get(User, pharm.id)
    assert final.status == "rejected"

    audits = db_session.query(AuditLog).filter(
        AuditLog.action == "pharmacist_rejected",
    ).all()
    assert len(audits) == 1, f"expected 1 audit log, got {len(audits)}"

    notifs = db_session.query(Notification).filter(
        Notification.user_id == pharm.id,
    ).all()
    assert len(notifs) == 1, f"expected 1 notification, got {len(notifs)}"

    db_session.query(AuditLog).filter(
        AuditLog.action == "pharmacist_rejected",
    ).delete()
    db_session.query(Notification).filter(
        Notification.user_id == pharm.id,
    ).delete()
    db_session.delete(pharm)
    db_session.delete(admin)
    db_session.commit()


# -------------------------------------------------------------------
# Photo purge (F11)
# -------------------------------------------------------------------


def _create_request_with_image(db_session, patient_id, description="test",
                                created_at=None):
    """Create a medication request and write a dummy file to storage."""
    import tempfile
    from app.core.storage import get_storage
    from app.models.medication_request import MedicationRequest
    from datetime import datetime, timezone

    from uuid import uuid4
    storage = get_storage()
    with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
        f.write(b"fake-image-bytes")
        tmp_path = f.name
    key = storage.save("prescriptions", f"test-{uuid4().hex}.png", tmp_path)
    import os
    os.unlink(tmp_path)
    req = MedicationRequest(
        patient_id=patient_id,
        image_path=key,
        description=description,
        status="active",
        wilaya_codes="19",
        expires_at=datetime.now(timezone.utc),
        created_at=created_at or datetime.now(timezone.utc),
    )
    db_session.add(req)
    db_session.commit()
    db_session.refresh(req)
    return req


def test_photo_purge_impact_returns_counts(client, db_session):
    """GET /admin/photos/purge-impact returns total and stale file counts."""
    from app.core.security import hash_password
    from app.models.user import User
    from datetime import datetime, timezone

    admin_phone = "0900006001"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    db_session.add(admin); db_session.commit()

    # Create a patient + request with image
    patient = User(name="Patient", phone="0900006002",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add(patient); db_session.commit()

    _create_request_with_image(db_session, patient.id)

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.get("/admin/photos/purge-impact", headers=headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["total_files"] >= 1
    assert body["stale_files"] >= 0


def test_photo_purge_impact_zero_when_no_images(client, db_session):
    """GET /admin/photos/purge-impact returns zero counts when no images exist."""
    from app.core.security import hash_password
    from app.models.user import User

    admin_phone = "0900006010"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    db_session.add(admin); db_session.commit()

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.get("/admin/photos/purge-impact", headers=headers)
    assert r.status_code == 200, r.text
    assert r.json()["total_files"] == 0
    assert r.json()["stale_files"] == 0


def test_photo_purge_stale_deletes_only_expired(client, db_session):
    """POST /admin/photos/purge-stale deletes files older than retention window."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.core.storage import get_storage
    from datetime import datetime, timezone

    admin_phone = "0900006020"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    patient = User(name="Patient", phone="0900006021",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add_all([admin, patient]); db_session.commit()

    # Create a request with an ancient image (older than retention)
    from datetime import timedelta
    old_req = _create_request_with_image(
        db_session, patient.id, description="old",
        created_at=datetime.now(timezone.utc) - timedelta(days=365),
    )
    storage = get_storage()
    key = old_req.image_path

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.post("/admin/photos/purge-stale", headers=headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["deleted_prescription_images"] >= 1
    assert body["duration_seconds"] >= 0
    assert body["message"]
    # The file should be gone from storage
    assert not storage.exists(key)


def test_photo_purge_all_rejects_wrong_gate(client, db_session):
    """POST /admin/photos/purge-all returns 422 when confirm is not 'PURGE ALL'."""
    from app.core.security import hash_password
    from app.models.user import User

    admin_phone = "0900006030"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    db_session.add(admin); db_session.commit()

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.post("/admin/photos/purge-all", json={"confirm": "WRONG"}, headers=headers)
    assert r.status_code == 422, r.text


def test_photo_purge_all_deletes_all_images(client, db_session):
    """POST /admin/photos/purge-all with correct gate deletes ALL images."""
    from app.core.security import hash_password
    from app.models.user import User
    from app.core.storage import get_storage

    admin_phone = "0900006040"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    patient = User(name="Patient", phone="0900006041",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add_all([admin, patient]); db_session.commit()

    # Create 2 requests with images
    req1 = _create_request_with_image(db_session, patient.id, description="a")
    req2 = _create_request_with_image(db_session, patient.id, description="b")
    storage = get_storage()
    key1 = req1.image_path
    key2 = req2.image_path

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.post("/admin/photos/purge-all", json={"confirm": "PURGE ALL"}, headers=headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["deleted_prescription_images"] >= 2
    assert body["duration_seconds"] >= 0
    assert not storage.exists(key1)
    assert not storage.exists(key2)


def test_photo_purge_requires_admin(client, db_session):
    """Photo purge endpoints return 401/403 for non-admin users."""
    from app.core.security import hash_password
    from app.models.user import User

    patient = User(name="Patient", phone="0900006050",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add(patient); db_session.commit()

    r_login = client.post("/auth/login", json={"phone": "0900006050", "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.get("/admin/photos/purge-impact", headers=headers)
    assert r.status_code == 403, r.text

    r = client.post("/admin/photos/purge-stale", headers=headers)
    assert r.status_code == 403, r.text

    r = client.post("/admin/photos/purge-all", json={"confirm": "PURGE ALL"}, headers=headers)
    assert r.status_code == 403, r.text


# --- photo preview (F11) ---


def test_photo_preview_stale_returns_oldest_first_with_pii(client, db_session):
    """GET /admin/photos/preview?scope=stale returns only stale rows with PII."""
    from datetime import datetime
    from app.core.security import hash_password
    from app.models.user import User
    from datetime import datetime, timedelta, timezone

    admin_phone = "0900006060"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    patient = User(name="Alice Patient", phone="0900006061",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add_all([admin, patient]); db_session.commit()

    now = datetime.now(timezone.utc)
    # 1 stale (2d ago), 2 young (1h ago, 30min ago) — only the stale shows
    _create_request_with_image(db_session, patient.id, description="old",
                               created_at=now - timedelta(days=2))
    _create_request_with_image(db_session, patient.id, description="mid",
                               created_at=now - timedelta(hours=1))
    _create_request_with_image(db_session, patient.id, description="fresh",
                               created_at=now - timedelta(minutes=30))

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.get("/admin/photos/preview?scope=stale", headers=headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["scope"] == "stale"
    assert body["total"] == 1
    assert len(body["items"]) == 1
    item = body["items"][0]
    assert item["patient_name"] == "Alice Patient"
    assert item["patient_phone"] == "0900006061"
    assert item["age_seconds"] > 86400  # at least 1d old


def test_photo_preview_all_ignores_cutoff(client, db_session):
    """GET /admin/photos/preview?scope=all returns every image row."""
    from app.core.security import hash_password
    from app.models.user import User
    from datetime import datetime, timedelta, timezone

    admin_phone = "0900006070"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    patient = User(name="Bob", phone="0900006071",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add_all([admin, patient]); db_session.commit()

    now = datetime.now(timezone.utc)
    _create_request_with_image(db_session, patient.id, description="a",
                               created_at=now - timedelta(days=2))
    _create_request_with_image(db_session, patient.id, description="b",
                               created_at=now - timedelta(hours=1))

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.get("/admin/photos/preview?scope=all", headers=headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["scope"] == "all"
    assert body["total"] == 2
    assert len(body["items"]) == 2
    # Oldest first (ASC order)
    ages = [it["age_seconds"] for it in body["items"]]
    assert ages[0] > ages[1]


def test_photo_preview_pagination(client, db_session):
    """GET /admin/photos/preview honours offset/limit."""
    from app.core.security import hash_password
    from app.models.user import User
    from datetime import datetime, timedelta, timezone

    admin_phone = "0900006080"
    admin = User(name="Admin", phone=admin_phone,
                 password_hash=hash_password("SuperSecret1"),
                 role="admin", status="active", token_version=0)
    patient = User(name="Carol", phone="0900006081",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add_all([admin, patient]); db_session.commit()

    now = datetime.now(timezone.utc)
    for i in range(15):
        _create_request_with_image(db_session, patient.id, description=f"r{i}",
                                   created_at=now - timedelta(minutes=i))

    r_login = client.post("/auth/login", json={"phone": admin_phone, "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    # First page: 10 items
    r1 = client.get("/admin/photos/preview?scope=all&limit=10&offset=0", headers=headers)
    assert r1.status_code == 200, r1.text
    b1 = r1.json()
    assert b1["total"] == 15
    assert len(b1["items"]) == 10

    # Second page: 5 items (the rest)
    r2 = client.get("/admin/photos/preview?scope=all&limit=10&offset=10", headers=headers)
    assert r2.status_code == 200, r2.text
    b2 = r2.json()
    assert b2["total"] == 15
    assert len(b2["items"]) == 5


def test_photo_preview_non_admin_returns_403(client, db_session):
    """GET /admin/photos/preview returns 403 for non-admin users."""
    from app.core.security import hash_password
    from app.models.user import User

    patient = User(name="Dave", phone="0900006090",
                   password_hash=hash_password("SuperSecret1"),
                   role="patient", status="active", token_version=0)
    db_session.add(patient); db_session.commit()

    r_login = client.post("/auth/login", json={"phone": "0900006090", "password": "SuperSecret1"})
    headers = {"Authorization": f"Bearer {r_login.json()['access_token']}"}

    r = client.get("/admin/photos/preview", headers=headers)
    assert r.status_code == 403, r.text
