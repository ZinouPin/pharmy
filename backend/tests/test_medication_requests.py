"""Medication-request lifecycle tests: create, extend, fulfill, expire."""
import io

from app.models.medication_request import MedicationRequest
from app.models.pharmacy_response import PharmacyResponse


def _png():
    return {"image": ("x.png", io.BytesIO(b"\x89PNG\r\n\x1a\n" + b"\x00" * 200), "image/png")}


def _create_patient_and_login(client, db_session, phone=None):
    create, login = _helpers(client, db_session)
    counter = _helpers.counter
    counter["i"] += 1
    if phone is None:
        phone = f"0900009{counter['i']:03d}"
    return create("patient", phone), login(phone)


def _helpers(client, db_session):
    from app.core.security import hash_password
    from app.models.user import User

    _helpers.counter = getattr(_helpers, "counter", {"i": 0})

    def _create(role, phone, status=None):
        if status is None:
            status = "active" if role in ("patient", "admin") else "approved"
        _helpers.counter["i"] += 1
        if phone.startswith("auto-"):
            phone = f"0900008{_helpers.counter['i']:03d}"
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


def test_create_request_success(client, db_session):
    patient, h = _create_patient_and_login(client, db_session)
    r = client.post("/requests", headers=h, files=_png(), data={"description": "need meds", "with_chifa": "true", "wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text
    body = r.json()
    assert body["status"] == "active"
    assert body["patient_id"] == str(patient.id)
    assert body["extension_count"] == 0
    assert body["with_chifa"] is True


def test_create_request_omits_chifa_defaults_to_false(client, db_session):
    patient, h = _create_patient_and_login(client, db_session)
    r = client.post("/requests", headers=h, files=_png(), data={"description": "missing chifa", "wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text
    assert r.json()["with_chifa"] is False


def test_create_request_stores_chifa(client, db_session):
    patient, h = _create_patient_and_login(client, db_session)
    r = client.post("/requests", headers=h, files=_png(), data={"with_chifa": "true", "description": "with chifa", "wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text
    assert r.json()["with_chifa"] is True

    r2 = client.post("/requests", headers=h, files=_png(), data={"with_chifa": "false", "description": "without chifa", "wilaya_codes": ["19"]})
    assert r2.status_code == 201, r2.text
    assert r2.json()["with_chifa"] is False


def test_create_request_stores_prescription_mode_specific(client, db_session):
    """When the patient picks "specific" (typed medication name) the
    backend stores and returns the mode on the create response."""
    _, h = _create_patient_and_login(client, db_session)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "description": "Amoxicillin 500mg",
            "prescription_mode": "specific",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["prescription_mode"] == "specific"


def test_create_request_stores_prescription_mode_full(client, db_session):
    """When the patient picks "full" (photo only) the backend stores the
    mode even though no description is sent."""
    _, h = _create_patient_and_login(client, db_session)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "prescription_mode": "full",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["prescription_mode"] == "full"
    # No description sent — the column on the ORM is NULL.
    assert r.json()["description"] is None


def test_create_request_omits_prescription_mode_defaults_to_null(client, db_session):
    """Backward-compat: legacy callers that don't send prescription_mode
    are accepted; the column is NULL on the response."""
    _, h = _create_patient_and_login(client, db_session)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={"description": "old-school request", "wilaya_codes": ["19"]},
    )
    assert r.status_code == 201, r.text
    assert r.json()["prescription_mode"] is None


def test_create_request_rejects_invalid_prescription_mode(client, db_session):
    """Anything other than 'full', 'specific', or omitted → 422."""
    _, h = _create_patient_and_login(client, db_session)
    r = client.post(
        "/requests",
        headers=h,
        files=_png(),
        data={
            "description": "x",
            "prescription_mode": "invalid",
            "wilaya_codes": ["19"],
        },
    )
    assert r.status_code == 422, r.text


def test_create_request_notifies_all_approved_pharmacists(client, db_session):
    """A new request fans out a notification to every approved pharmacist
    whose wilaya_codes intersect the request's wilaya_codes."""
    from app.models.notification import Notification
    from app.models.pharmacist_profile import PharmacistProfile
    from app.core.algeria import codes_to_csv

    create, login = _helpers(client, db_session)
    # Two approved pharmacists + one pending (must NOT be notified).
    ph1 = create("pharmacist", "auto-")
    ph2 = create("pharmacist", "auto-")
    create("pharmacist", "auto-", status="pending")
    # Create profiles with wilaya_codes="19" so they match the request's
    # default wilaya. Without this, the fail-closed notification filter
    # skips them (no profile = no wilaya_codes = no notification).
    for ph in (ph1, ph2):
        db_session.add(PharmacistProfile(
            user_id=ph.id, pharmacy_name="X", pharmacy_address="Y",
            wilaya_codes=codes_to_csv(["19"]),
            proof_document_path="pharmacist_documents/x.pdf",
        ))
    db_session.commit()

    patient, h = _create_patient_and_login(client, db_session)
    r = client.post("/requests", headers=h, files=_png(), data={"wilaya_codes": ["19"]})
    assert r.status_code == 201, r.text

    # Each approved pharmacist received exactly one new-request notification.
    def new_request_count(user_id) -> int:
        return (
            db_session.query(Notification)
            .filter(Notification.user_id == user_id, Notification.type == "new_request")
            .count()
        )

    assert new_request_count(ph1.id) == 1
    assert new_request_count(ph2.id) == 1
    # Pending pharmacists and the patient are not notified.
    assert (
        db_session.query(Notification).filter(
            Notification.type == "new_request"
        ).count()
        == 2
    )


def test_extend_request_once(client, db_session):
    _, h = _create_patient_and_login(client, db_session)
    rid = client.post("/requests", headers=h, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    r = client.post(f"/requests/{rid}/extend", headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["extension_count"] == 1
    # second extension blocked
    r2 = client.post(f"/requests/{rid}/extend", headers=h)
    assert r2.status_code == 400


def test_fulfill_request_via_response(client, db_session):
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    resp = client.post(
        f"/requests/{rid}/responses",
        headers=hh, json={"response_status": "YES"},
    )
    assert resp.status_code == 201, resp.text
    resp_id = resp.json()["id"]

    # Phase 17 — patient accepts → request goes to pending_fulfillment (NOT
    # fulfilled). The responding pharmacist must then confirm fulfilment.
    r = client.post(f"/responses/{resp_id}/accept", headers=hp)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "pending_fulfillment"

    # Pharmacist confirms fulfilment.
    confirm = client.post(f"/requests/{rid}/confirm-fulfillment", headers=hh)
    assert confirm.status_code == 200, confirm.text
    body = confirm.json()
    assert body["status"] == "fulfilled"
    assert body["fulfilled_by_response_id"] == resp_id
    assert body["fulfilled_at"] is not None


def test_expire_job_transitions_expired_requests(client, db_session):
    from datetime import datetime, timedelta, timezone
    from app.tasks import request_expiration as task_mod
    from app.tasks.request_expiration import run_expiration_job
    from sqlalchemy.orm import sessionmaker

    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    hp = login(pat.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]

    # backdate expiry into the past
    import uuid as _uuid
    req = db_session.get(MedicationRequest, _uuid.UUID(rid))
    req.expires_at = datetime.now(timezone.utc) - timedelta(minutes=5)
    db_session.commit()

    TestSession = sessionmaker(bind=db_session.bind)
    orig = task_mod.SessionLocal
    task_mod.SessionLocal = TestSession
    try:
        count = run_expiration_job()
    finally:
        task_mod.SessionLocal = orig
    assert count == 1
    db_session.expire_all()
    assert db_session.get(MedicationRequest, _uuid.UUID(rid)).status == "expired"


def test_delete_own_active_request(client, db_session):
    """A patient can delete their own active request; it + its responses are gone."""
    import uuid as _uuid

    from app.models.pharmacy_response import PharmacyResponse

    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    resp = client.post(
        f"/requests/{rid}/responses", headers=hh, json={"response_status": "YES"}
    )
    assert resp.status_code == 201, resp.text
    resp_id = resp.json()["id"]

    r = client.delete(f"/requests/{rid}", headers=hp)
    assert r.status_code == 204, r.text

    db_session.expire_all()
    assert db_session.get(MedicationRequest, _uuid.UUID(rid)) is None
    assert db_session.get(PharmacyResponse, _uuid.UUID(resp_id)) is None


def test_delete_fulfilled_request_blocked(client, db_session):
    """A fulfilled request (completed transaction) cannot be deleted."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    resp_id = client.post(
        f"/requests/{rid}/responses", headers=hh, json={"response_status": "YES"}
    ).json()["id"]
    client.post(f"/responses/{resp_id}/accept", headers=hp)  # -> pending_fulfillment
    client.post(f"/requests/{rid}/confirm-fulfillment", headers=hh)  # -> fulfilled

    r = client.delete(f"/requests/{rid}", headers=hp)
    assert r.status_code == 409, r.text


def test_delete_other_patients_request_blocked(client, db_session):
    """A patient cannot delete another patient's request."""
    import uuid as _uuid

    create, login = _helpers(client, db_session)
    owner = create("patient", "auto-")
    intruder = create("patient", "auto-")
    h_owner = login(owner.phone)
    h_intruder = login(intruder.phone)

    rid = client.post("/requests", headers=h_owner, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]

    r = client.delete(f"/requests/{rid}", headers=h_intruder)
    assert r.status_code == 403, r.text
    db_session.expire_all()
    assert db_session.get(MedicationRequest, _uuid.UUID(rid)) is not None


# ---------------------------------------------------------------------------
# Pagination tests for unbounded .all() methods (ENG-011)
# ---------------------------------------------------------------------------


def _seed_many_requests(client, headers, n=15):
    """Create *n* requests and return their IDs in creation order."""
    ids = []
    for i in range(n):
        r = client.post("/requests", headers=headers, files=_png(), data={"wilaya_codes": ["19"]})
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    return ids


def _latest(db_session, role: str):
    from app.models.user import User
    return (
        db_session.query(User)
        .filter(User.role == role)
        .order_by(User.created_at.desc())
        .first()
    )


class TestGetMePagination:
    """GET /requests/me  (list_by_patient)"""

    def test_default_returns_all(self, client, db_session):
        _, h = _create_patient_and_login(client, db_session)
        _seed_many_requests(client, h, n=3)
        r = client.get("/requests/me", headers=h)
        assert r.status_code == 200, r.text
        assert len(r.json()) == 3

    def test_limit(self, client, db_session):
        _, h = _create_patient_and_login(client, db_session)
        _seed_many_requests(client, h, n=5)  # MAX_ACTIVE_REQUESTS_PER_PATIENT=5
        r = client.get("/requests/me?limit=3", headers=h)
        assert r.status_code == 200, r.text
        assert len(r.json()) == 3

    def test_skip(self, client, db_session):
        _, h = _create_patient_and_login(client, db_session)
        _seed_many_requests(client, h, n=5)
        all_ = client.get("/requests/me", headers=h).json()
        skipped = client.get("/requests/me?skip=2", headers=h).json()
        assert len(skipped) == 3
        assert skipped[0]["id"] == all_[2]["id"]


class TestActivePagination:
    """GET /requests/active  (list_active)"""

    def test_limit(self, client, db_session):
        create, login = _helpers(client, db_session)
        create("patient", "auto-")
        create("pharmacist", "auto-")
        pat = _latest(db_session, "patient")
        ph = _latest(db_session, "pharmacist")
        hp = login(pat.phone)
        hh = login(ph.phone)
        for _ in range(5):  # MAX_ACTIVE_REQUESTS_PER_PATIENT=5
            client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]})
        r = client.get("/requests/active?limit=3", headers=hh)
        assert r.status_code == 200, r.text
        assert len(r.json()) == 3

    def test_skip(self, client, db_session):
        create, login = _helpers(client, db_session)
        create("patient", "auto-")
        create("pharmacist", "auto-")
        pat = _latest(db_session, "patient")
        ph = _latest(db_session, "pharmacist")
        hp = login(pat.phone)
        hh = login(ph.phone)
        for _ in range(5):
            client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]})
        all_ = client.get("/requests/active", headers=hh).json()
        skipped = client.get("/requests/active?skip=2", headers=hh).json()
        assert len(skipped) == 3
        assert skipped[0]["id"] == all_[2]["id"]


class TestHistoryPagination:
    """GET /requests/history  (list_history_for_patient)"""

    def _make_history(self, client, db_session, phone, n):
        """Create n terminal requests via the service."""
        from datetime import datetime, timedelta, timezone
        import uuid as _uuid

        create, login = _helpers(client, db_session)
        pat = create("patient", phone)
        h = login(pat.phone)
        ids = []
        for _ in range(n):
            rid = client.post("/requests", headers=h, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
            # Force-fulfil via direct DB update (simpler than full flow)
            req = db_session.get(MedicationRequest, _uuid.UUID(rid))
            req.status = "fulfilled"
            db_session.commit()
            ids.append(rid)
        return h, ids

    def test_limit(self, client, db_session):
        h, _ = self._make_history(client, db_session, "auto-", 10)
        r = client.get("/requests/history?limit=3", headers=h)
        assert r.status_code == 200, r.text
        assert len(r.json()) == 3

    def test_skip(self, client, db_session):
        h, _ = self._make_history(client, db_session, "auto-", 5)
        all_ = client.get("/requests/history", headers=h).json()
        skipped = client.get("/requests/history?skip=2", headers=h).json()
        assert len(skipped) == 3
        assert skipped[0]["id"] == all_[2]["id"]


class TestResponseCount:
    """GET /requests/me, /requests/history, /requests/{id} return `response_count`.

    The count is a single batched COUNT(*) over the page's request IDs
    (no N+1). Frontend renders it as the "X responses" pill on the list
    card and the "(N)" badge on the detail page header. Privacy: it's
    JUST a count — no pharmacy name / address / phone leaks into the
    list response.
    """

    def _seed(self, client, db_session, n_pharmacists: int):
        """Create a patient + request + n distinct pharmacist responses.

        Returns (patient, patient_headers, request_id, pharmacist_headers_list).
        """
        create, login = _helpers(client, db_session)
        pat = create("patient", "auto-")
        hp = login(pat.phone)
        rid = client.post(
            "/requests",
            headers=hp,
            files=_png(),
            data={"wilaya_codes": ["19"]},
        ).json()["id"]
        hh_list = []
        for _ in range(n_pharmacists):
            # Capture the user object directly from `create` — relying on
            # `_latest` (ORDER BY created_at DESC) is unsafe because SQLite
            # stores created_at with second precision; ties within the same
            # second leave the order undefined and `_latest` can return a
            # previous pharmacist, breaking the "distinct user per response"
            # invariant this test relies on.
            pharm = create("pharmacist", "auto-")
            hh = login(pharm.phone)
            hh_list.append(hh)
            r = client.post(
                f"/requests/{rid}/responses",
                headers=hh,
                json={"response_status": "YES"},
            )
            assert r.status_code == 201, (
                f"pharmacist seed failed: {r.status_code} {r.text}"
            )
        return pat, hp, rid, hh_list

    def test_me_response_count_zero_when_no_responses(
        self, client, db_session
    ):
        _pat, hp, _rid, _hhs = self._seed(client, db_session, n_pharmacists=0)
        body = client.get("/requests/me", headers=hp).json()
        assert len(body) >= 1
        assert body[0]["response_count"] == 0

    def test_me_response_count_matches_pharmacy_responses(
        self, client, db_session
    ):
        _pat, hp, rid, _hhs = self._seed(client, db_session, n_pharmacists=3)
        body = client.get("/requests/me", headers=hp).json()
        seeded = next(r for r in body if r["id"] == rid)
        assert seeded["response_count"] == 3

    def test_history_response_count(self, client, db_session):
        import uuid as _uuid
        from app.models.medication_request import MedicationRequest

        pat, hp, rid, _hhs = self._seed(client, db_session, n_pharmacists=2)
        # Force-fulfil so the request lands in history.
        db_session.query(MedicationRequest).filter(
            MedicationRequest.id == _uuid.UUID(rid)
        ).update({"status": "fulfilled"})
        db_session.commit()
        body = client.get("/requests/history", headers=hp).json()
        seeded = next(r for r in body if r["id"] == rid)
        assert seeded["response_count"] == 2

    def test_detail_response_count(self, client, db_session):
        pat, hp, rid, _hhs = self._seed(client, db_session, n_pharmacists=1)
        body = client.get(f"/requests/{rid}", headers=hp).json()
        assert body["id"] == rid
        assert body["response_count"] == 1

    def test_other_patients_do_not_see_count_for_strangers_request(
        self, client, db_session
    ):
        """Privacy boundary: a different patient must not be able to fetch
        the detail of someone else's request — and the list endpoint is
        per-patient so it never surfaces another patient's data.

        The current router returns 403 (not 404) on an out-of-scope
        request — both are valid choices; the codebase chose 403 to make
        the owner check explicit. (See `get_for_patient` in
        `medication_request_service.py`.)
        """
        _pat, _hp, rid, _hhs = self._seed(client, db_session, n_pharmacists=2)
        # Second patient.
        create, login = _helpers(client, db_session)
        other = create("patient", "auto-")
        h_other = login(other.phone)
        # 403 on the detail (the other patient doesn't own it).
        assert client.get(f"/requests/{rid}", headers=h_other).status_code == 403
        # /me returns the second patient's own requests only (not the
        # stranger's request), so the count never leaks.
        body = client.get("/requests/me", headers=h_other).json()
        assert all(r["id"] != rid for r in body)


class TestPharmacistHistoryPagination:
    """GET /responses/history  (list_history_for_pharmacist)"""

    def test_limit(self, client, db_session):
        create, login = _helpers(client, db_session)
        create("patient", "auto-")
        create("pharmacist", "auto-")
        pat = _latest(db_session, "patient")
        pharm = _latest(db_session, "pharmacist")
        hp = login(pat.phone)
        hh = login(pharm.phone)
        for _ in range(5):  # MAX_ACTIVE_REQUESTS_PER_PATIENT=5
            rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
            client.post(f"/requests/{rid}/responses", headers=hh,
                        json={"response_status": "YES"})
        r = client.get("/responses/history?limit=3", headers=hh)
        assert r.status_code == 200, r.text
        assert len(r.json()) == 3

    def test_skip(self, client, db_session):
        create, login = _helpers(client, db_session)
        create("patient", "auto-")
        create("pharmacist", "auto-")
        pat = _latest(db_session, "patient")
        pharm = _latest(db_session, "pharmacist")
        hp = login(pat.phone)
        hh = login(pharm.phone)
        for _ in range(5):
            rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
            client.post(f"/requests/{rid}/responses", headers=hh,
                        json={"response_status": "YES"})
        all_ = client.get("/responses/history", headers=hh).json()
        skipped = client.get("/responses/history?skip=2", headers=hh).json()
        assert len(skipped) == 3
        assert skipped[0]["id"] == all_[2]["id"]


# ---------------------------------------------------------------------------
# Patient-fulfilled loop + either-party undo (Phase 17 extension).
# ---------------------------------------------------------------------------

def _accept_and_fulfill(client, hp, hh, db_session, *, fulfill_actor: str = "pharmacist"):
    """Helper: create a request, the patient accepts the YES response,
    and either party confirms fulfilment. Returns (request_id, response_id)."""
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    resp = client.post(
        f"/requests/{rid}/responses",
        headers=hh,
        json={"response_status": "YES"},
    )
    assert resp.status_code == 201, resp.text
    resp_id = resp.json()["id"]
    accept = client.post(f"/responses/{resp_id}/accept", headers=hp)
    assert accept.status_code == 200, accept.text
    assert accept.json()["status"] == "pending_fulfillment"

    actor_h = hp if fulfill_actor == "patient" else hh
    confirm = client.post(f"/requests/{rid}/confirm-fulfillment", headers=actor_h)
    assert confirm.status_code == 200, confirm.text
    return rid, resp_id


def test_patient_can_confirm_pending_fulfillment(client, db_session):
    """Patient who owns the request can call confirm-fulfillment while
    the request is in pending_fulfillment (the patient's path)."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid, resp_id = _accept_and_fulfill(
        client, hp, hh, db_session, fulfill_actor="patient"
    )

    body = client.get(f"/requests/{rid}", headers=hp).json()
    assert body["status"] == "fulfilled"
    assert body["fulfilled_by_response_id"] == resp_id
    assert body["fulfilled_at"] is not None
    assert body["fulfillment_cycles"] == 1


def test_other_patient_cannot_confirm_someone_elses_request(client, db_session):
    """A different patient gets 403 on someone else's confirm-fulfillment."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")  # owner
    create("pharmacist", "auto-")
    create("patient", "auto-")  # intruder
    owner = _latest(db_session, "patient")  # first one alphabetically? — see note
    # To avoid ordering ambiguity, look up by phone instead.
    from app.models.user import User
    patients = db_session.query(User).filter(User.role == "patient").all()
    pharm = db_session.query(User).filter(User.role == "pharmacist").one()
    # Pick the two patients deterministically: the one whose request
    # we'll create vs the one we'll try to confirm with.
    owner_pat = patients[0]
    intruder_pat = patients[1]
    hp_owner = login(owner_pat.phone)
    hp_intruder = login(intruder_pat.phone)
    hh = login(pharm.phone)

    rid, _ = _accept_and_fulfill(client, hp_owner, hh, db_session, fulfill_actor="pharmacist")

    # Intruder tries to confirm a request they don't own. The patient-side
    # 403 fires because the actor is a patient but isn't the owner.
    resp2 = client.post(
        f"/requests/{rid}/confirm-fulfillment", headers=hp_intruder
    )
    assert resp2.status_code == 403, resp2.text


def test_patient_cannot_confirm_when_request_is_active(client, db_session):
    """Patient confirms an active (not yet accepted) request → 409."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    hp = login(pat.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]

    r = client.post(f"/requests/{rid}/confirm-fulfillment", headers=hp)
    assert r.status_code == 409, r.text


def test_patient_confirm_audit_log_records_actor_role(client, db_session):
    """Audit log details for a patient-confirmed fulfilment include
    'actor_role: patient' so analytics can segment."""
    from app.models.audit_log import AuditLog

    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    _accept_and_fulfill(client, hp, hh, db_session, fulfill_actor="patient")

    rows = (
        db_session.query(AuditLog)
        .filter(AuditLog.action == "request_fulfilled")
        .all()
    )
    assert len(rows) == 1
    assert "Patient" in rows[0].details
    assert "fulfillment_cycles=1" in rows[0].details


def test_patient_can_undo_fulfillment(client, db_session):
    """Patient reverses a fulfilment they previously confirmed (or that
    the pharmacist confirmed). Status returns to active and the
    acceptance is cleared."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid, _ = _accept_and_fulfill(client, hp, hh, db_session, fulfill_actor="pharmacist")

    # Patient undoes.
    r = client.post(f"/requests/{rid}/undo-fulfillment", headers=hp)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "active"
    assert body["accepted_response_id"] is None
    assert body["fulfilled_at"] is None
    assert body["fulfilled_by_response_id"] is None
    # Cycle count is preserved.
    assert body["fulfillment_cycles"] == 1


def test_pharmacist_can_undo_fulfillment(client, db_session):
    """Pharmacist reverses a fulfilment they previously confirmed."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid, _ = _accept_and_fulfill(client, hp, hh, db_session, fulfill_actor="pharmacist")

    # Pharmacist undoes.
    r = client.post(f"/requests/{rid}/undo-fulfillment", headers=hh)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "active"
    assert body["accepted_response_id"] is None


def test_other_party_cannot_undo_fulfillment(client, db_session):
    """A third party (another patient) gets 403 on undo-fulfillment."""
    from app.models.user import User

    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    create("patient", "auto-")  # intruder
    patients = db_session.query(User).filter(User.role == "patient").all()
    pharm = db_session.query(User).filter(User.role == "pharmacist").one()
    owner_pat, intruder_pat = patients[0], patients[1]
    hp_owner = login(owner_pat.phone)
    hp_intruder = login(intruder_pat.phone)
    hh = login(pharm.phone)

    rid, _ = _accept_and_fulfill(client, hp_owner, hh, db_session, fulfill_actor="pharmacist")

    # Intruder patient tries to undo.
    r = client.post(f"/requests/{rid}/undo-fulfillment", headers=hp_intruder)
    assert r.status_code == 403, r.text


def test_undo_auth_runs_before_status_check_no_state_leak(client, db_session):
    """An unauthorized caller must get 403 (not a 409) even when the request
    is NOT in 'fulfilled' — otherwise the 409 detail leaks the request's
    lifecycle state to a caller who isn't allowed to act on it.

    Regression test for undo_fulfillment: previously the status check ran
    before the authorization check, so an intruder probing an active request
    received a 409 "This request is open; nothing to undo…" revealing the
    status. Now the 403 fires first (mirroring confirm_fulfillment).
    """
    from app.models.user import User

    create, login = _helpers(client, db_session)
    create("patient", "auto-")   # owner
    create("pharmacist", "auto-")
    create("patient", "auto-")   # intruder
    patients = db_session.query(User).filter(User.role == "patient").all()
    pharm = db_session.query(User).filter(User.role == "pharmacist").one()
    owner_pat, intruder_pat = patients[0], patients[1]
    hp_owner = login(owner_pat.phone)
    hp_intruder = login(intruder_pat.phone)

    # Owner creates a request that stays ACTIVE (never accepted/fulfilled).
    rid = client.post(
        "/requests", headers=hp_owner, files=_png(), data={"wilaya_codes": ["19"]}
    ).json()["id"]

    # Intruder probes undo-fulfillment on the active request.
    r = client.post(f"/requests/{rid}/undo-fulfillment", headers=hp_intruder)
    # Must be 403 (unauthorized) — NOT 409 (which would leak "active" status).
    assert r.status_code == 403, r.text
    assert "409" not in r.text


def test_undo_when_not_fulfilled(client, db_session):
    """Undo on an active (not yet fulfilled) request → 409."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    pat = _latest(db_session, "patient")
    hp = login(pat.phone)
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]

    r = client.post(f"/requests/{rid}/undo-fulfillment", headers=hp)
    assert r.status_code == 409, r.text


def test_max_two_confirm_cycles(client, db_session):
    """After 2 confirm/undo cycles, the 3rd confirm attempt returns 409
    with the cycle-cap message. Cycle count is preserved across undos."""
    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    # Cycle 1: patient accepts + pharmacist confirms (cycles=1).
    rid = client.post("/requests", headers=hp, files=_png(), data={"wilaya_codes": ["19"]}).json()["id"]
    resp = client.post(f"/requests/{rid}/responses", headers=hh, json={"response_status": "YES"})
    resp_id = resp.json()["id"]
    client.post(f"/responses/{resp_id}/accept", headers=hp)
    assert client.post(f"/requests/{rid}/confirm-fulfillment", headers=hh).status_code == 200
    assert client.get(f"/requests/{rid}", headers=hp).json()["fulfillment_cycles"] == 1

    # Patient undoes (cycles still 1).
    assert client.post(f"/requests/{rid}/undo-fulfillment", headers=hp).status_code == 200

    # Cycle 2: patient re-accepts the same response, pharmacist re-confirms (cycles=2).
    client.post(f"/responses/{resp_id}/accept", headers=hp)
    assert client.post(f"/requests/{rid}/confirm-fulfillment", headers=hh).status_code == 200
    assert client.get(f"/requests/{rid}", headers=hp).json()["fulfillment_cycles"] == 2

    # Patient undoes again.
    assert client.post(f"/requests/{rid}/undo-fulfillment", headers=hp).status_code == 200

    # Cycle 3 attempt: patient re-accepts, but the confirm hits the cap → 409.
    client.post(f"/responses/{resp_id}/accept", headers=hp)
    cap_r = client.post(f"/requests/{rid}/confirm-fulfillment", headers=hh)
    assert cap_r.status_code == 409, cap_r.text
    assert "maximum of 2" in cap_r.json()["detail"].lower()


def test_undo_notifies_only_the_other_party(client, db_session):
    """When the patient undoes, only the pharmacist gets a
    'fulfillment_reversed' notification. The patient (actor) does NOT."""
    from app.models.notification import Notification

    create, login = _helpers(client, db_session)
    create("patient", "auto-")
    create("pharmacist", "auto-")
    pat = _latest(db_session, "patient")
    pharm = _latest(db_session, "pharmacist")
    hp = login(pat.phone)
    hh = login(pharm.phone)

    rid, _ = _accept_and_fulfill(client, hp, hh, db_session, fulfill_actor="pharmacist")
    # Sanity: 0 reversed notifications before the undo.
    assert (
        db_session.query(Notification)
        .filter(Notification.type == "fulfillment_reversed")
        .count()
        == 0
    )

    # Patient undoes.
    r = client.post(f"/requests/{rid}/undo-fulfillment", headers=hp)
    assert r.status_code == 200, r.text

    notifs = (
        db_session.query(Notification)
        .filter(Notification.type == "fulfillment_reversed")
        .all()
    )
    # Exactly 1 — to the pharmacist only.
    assert len(notifs) == 1
    assert str(notifs[0].user_id) == str(pharm.id)
    assert "reopened" in notifs[0].title.lower() or "reopen" in notifs[0].title.lower()

