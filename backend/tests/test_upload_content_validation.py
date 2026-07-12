"""Phase 16 M4 — upload content validation (magic bytes).

Validators must inspect the ACTUAL file content, not just the declared
content-type / extension. A renamed executable and a polyglot payload must be
rejected even if their declared MIME + extension pass.
"""
import io


def _png_bytes():
    return b"\x89PNG\r\n\x1a\n" + b"\x00" * 200


def _jpg_bytes():
    # JPEG SOI + a minimal body.
    return b"\xff\xd8\xff\xe0" + b"\x00" * 50


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    counter = {"i": 0}

    def _create(role, phone):
        status = "active" if role in ("patient", "admin") else "approved"
        counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0990005{counter['i']:03d}"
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


def test_valid_png_accepted(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    h = login(pat.phone)
    r = client.post("/requests", headers=h,
                    files={"image": ("ok.png", io.BytesIO(_png_bytes()), "image/png")},
                    data={"wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text


def test_valid_jpg_accepted(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    h = login(pat.phone)
    r = client.post("/requests", headers=h,
                    files={"image": ("ok.jpg", io.BytesIO(_jpg_bytes()), "image/jpeg")},
                    data={"wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text


def test_renamed_executable_rejected(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    h = login(pat.phone)
    exe = b"MZ\x90\x00" + b"\x00" * 200
    r = client.post("/requests", headers=h,
                    files={"image": ("evil.png", io.BytesIO(exe), "image/png")},
                    data={"wilaya_codes": ["19"]})
    assert r.status_code == 415, r.text


def test_polyglot_payload_rejected(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    h = login(pat.phone)
    php = b"<?php system($_GET['c']); ?>" + b"\x00" * 100
    r = client.post("/requests", headers=h,
                    files={"image": ("poly.png", io.BytesIO(php), "image/png")},
                    data={"wilaya_codes": ["19"]})
    assert r.status_code == 415, r.text


def test_traversal_still_blocked(client, db_session):
    from app.models.medication_request import MedicationRequest
    import uuid as _uuid
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    h = login(pat.phone)
    rid = client.post("/requests", headers=h,
                      files={"image": ("x.png", io.BytesIO(_png_bytes()), "image/png")},
                      data={"wilaya_codes": ["19"]}).json()["id"]
    db_session.expire_all()
    req = db_session.get(MedicationRequest, _uuid.UUID(rid))
    req.image_path = "../../etc/passwd"
    db_session.commit()
    r = client.get(f"/requests/{rid}/image", headers=h)
    assert r.status_code == 404


def test_pharmacist_pdf_content_validated(client, db_session):
    """The pharmacist proof-document path also sniffs content."""
    create, login = _helpers(client, db_session)
    pdf = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n" + b"\x00" * 50
    r = client.post(
        "/auth/register/pharmacist",
        data={"name": "PH", "phone": "0990005001",
              "password": "SuperSecret1",
              "pharmacy_name": "X", "pharmacy_address": "Y",
              "wilaya_codes": ["19"]},
        files={"proof_document": ("p.pdf", io.BytesIO(pdf), "application/pdf")},
    )
    assert r.status_code == 201, r.text

    exe = b"MZ\x90\x00" + b"\x00" * 50
    r2 = client.post(
        "/auth/register/pharmacist",
        data={"name": "PH", "phone": "0990005002",
              "password": "SuperSecret1",
              "pharmacy_name": "X", "pharmacy_address": "Y",
              "wilaya_codes": ["19"]},
        files={"proof_document": ("p.pdf", io.BytesIO(exe), "application/pdf")},
    )
    assert r2.status_code == 415, r2.text


