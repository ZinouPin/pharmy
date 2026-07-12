"""Concurrency tests (Phase 14 O9).

IMPORTANT — test-fidelity note:
  SQLite + StaticPool = ONE shared connection, so true statement-level
  interleaving cannot be forced with threads (ops serialize on the GIL +
  single connection). A real double-accept race only manifests on a
  multi-connection DB (Postgres). To prove the FIX rather than the DB's
  serialization, these tests use DETERMINISTIC INTERLEAVING: they reproduce
  the exact sequence the old code allowed (caller A reads active, caller B
  reads active, both attempt to fulfill) and assert that the atomic guard
  rejects the second. This tests the guard logic, which is what the fix is.

  The duplicate-response test additionally relies on the DB unique
  constraint (uq_response_request_pharmacist), exercised directly.
"""
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.medication_request import MedicationRequest
from app.models.pharmacy_response import PharmacyResponse


def _seed_request_two_responses(db_session, *, patient_id, ph1_id, ph2_id,
                                expires_in_hours=1):
    req = MedicationRequest(
        id=uuid.uuid4(),
        patient_id=patient_id,
        image_path="medication_requests/x.png",
        description="race",
        status="active",
        expires_at=datetime.now(timezone.utc) + timedelta(hours=expires_in_hours),
        extension_count=0,
    )
    r1 = PharmacyResponse(id=uuid.uuid4(), request_id=req.id,
                          pharmacist_id=ph1_id, response_status="YES")
    r2 = PharmacyResponse(id=uuid.uuid4(), request_id=req.id,
                          pharmacist_id=ph2_id, response_status="YES")
    db_session.add_all([req, r1, r2])
    db_session.commit()
    return str(req.id), str(r1.id), str(r2.id)


def _make_users(db_session):
    from app.core.security import hash_password
    from app.models.user import User
    p = User(name="P", phone="0990001001", password_hash=hash_password("x"),
             role="patient", status="active", token_version=0)
    ph1 = User(name="PH1", phone="0990001002", password_hash=hash_password("x"),
               role="pharmacist", status="approved", token_version=0)
    ph2 = User(name="PH2", phone="0990001003", password_hash=hash_password("x"),
               role="pharmacist", status="approved", token_version=0)
    db_session.add_all([p, ph1, ph2])
    db_session.commit()
    db_session.refresh(p); db_session.refresh(ph1); db_session.refresh(ph2)
    return p, ph1, ph2


def _cleanup_users(db_session, *users):
    from sqlalchemy import delete
    from app.models.audit_log import AuditLog
    from app.models.notification import Notification
    from app.models.login_attempt import LoginAttempt
    for u in users:
        db_session.execute(delete(AuditLog).where(
            (AuditLog.actor_user_id == u.id) | (AuditLog.entity_id == u.id)))
        db_session.execute(delete(Notification).where(Notification.user_id == u.id))
        db_session.execute(delete(LoginAttempt).where(LoginAttempt.identifier == u.phone))
    db_session.query(PharmacyResponse).delete()
    db_session.query(MedicationRequest).delete()
    for u in users:
        db_session.delete(u)
    db_session.commit()


def _new_session(db_session):
    """A fresh session on the test engine, simulating a new HTTP request txn."""
    from sqlalchemy.orm import sessionmaker
    return sessionmaker(bind=db_session.bind, autoflush=False, autocommit=False)()


# ----------------------------------------------------------------------
# C1: double-accept — deterministic interleaving of the guard.
# Caller A and caller B both observe status='active' (the race window),
# then both attempt to fulfill. The atomic conditional UPDATE must let
# exactly one win.
# ----------------------------------------------------------------------

def test_double_accept_only_one_wins(client, db_session):
    from app.models.user import User

    p, ph1, ph2 = _make_users(db_session)
    req_id, r1_id, r2_id = _seed_request_two_responses(
        db_session, patient_id=p.id, ph1_id=ph1.id, ph2_id=ph2.id
    )

    # --- reproduce the race window deterministically ---
    # Two independent sessions (== two HTTP requests) each READ the request
    # and observe status='active' BEFORE either writes. This is exactly the
    # interleaving the old code permitted under Postgres concurrency.
    sa = _new_session(db_session)
    sb = _new_session(db_session)
    from app.services.pharmacy_response_service import PharmacyResponseService
    pa = PharmacyResponseService(sa)
    pb = PharmacyResponseService(sb)
    patient_a = sa.get(User, p.id)
    patient_b = sb.get(User, p.id)

    # Both read first (the TOCTOU window):
    req_a = pa.request_repo.get_by_id(req_id)
    req_b = pb.request_repo.get_by_id(req_id)
    assert req_a.status == "active" and req_b.status == "active"

    # Now both attempt to accept their own response.
    outcomes = {}
    try:
        pa.accept_response(r1_id, patient_a)
        outcomes["a"] = "ok"
    except Exception as e:
        outcomes["a"] = ("err", getattr(e, "status_code", type(e).__name__))
    try:
        pb.accept_response(r2_id, patient_b)
        outcomes["b"] = "ok"
    except Exception as e:
        outcomes["b"] = ("err", getattr(e, "status_code", type(e).__name__))
    sa.close(); sb.close()

    oks = [k for k, v in outcomes.items() if v == "ok"]
    errs = [k for k, v in outcomes.items() if v != "ok"]
    assert len(oks) == 1, f"expected exactly one success, got {outcomes}"
    assert len(errs) == 1, f"expected exactly one conflict, got {outcomes}"
    assert outcomes[errs[0]][1] == 409, outcomes

    # accepted_response_id is one of the two and STABLE.
    db_session.expire_all()
    final = db_session.get(MedicationRequest, uuid.UUID(req_id))
    assert str(final.accepted_response_id) in {r1_id, r2_id}
    # Phase 17 — accepting only flips to pending_fulfillment. The responding
    # pharmacist still has to confirm before it becomes fulfilled.
    assert final.status == "pending_fulfillment"
    winner_id = str(final.accepted_response_id)

    # Immutability (O4): a later accept on the OTHER response must NOT mutate
    # accepted_response_id and must 409 (now "already pending" — the more
    # specific message the service emits for this case).
    s2 = _new_session(db_session)
    svc2 = PharmacyResponseService(s2)
    patient2 = s2.get(User, p.id)
    loser_id = r1_id if winner_id == r2_id else r2_id
    try:
        svc2.accept_response(loser_id, patient2)
        raise AssertionError("second accept should have been rejected")
    except Exception as e:
        assert getattr(e, "status_code", None) == 409, e
    s2.close()
    db_session.expire_all()
    final2 = db_session.get(MedicationRequest, uuid.UUID(req_id))
    assert str(final2.accepted_response_id) == winner_id, "accepted_response_id mutated!"

    # Notification integrity: exactly one pharmacist received the acceptance
    # notice (Phase 17 message copy references "accepted your response").
    from app.models.notification import Notification
    acceptance_recipients = {
        n.user_id for n in db_session.query(Notification).filter(
            Notification.user_id.in_([ph1.id, ph2.id])
        ).all()
        if "accepted your response" in (n.message or "")
    }
    assert len(acceptance_recipients) == 1, acceptance_recipients

    _cleanup_users(db_session, p, ph1, ph2)


# ----------------------------------------------------------------------
# fulfill vs expire: only one transition wins; final state is consistent.
# ----------------------------------------------------------------------

def test_accept_vs_expire_only_one_wins(client, db_session):
    """Phase 17 — patient accept (pending_fulfillment) vs scheduler expire
    (expired). Both share the conditional UPDATE guard; only one wins."""
    from app.models.user import User

    p, ph1, ph2 = _make_users(db_session)
    # Request already past expiry but still status='active' (expire candidate).
    req_id, r1_id, _ = _seed_request_two_responses(
        db_session, patient_id=p.id, ph1_id=ph1.id, ph2_id=ph2.id,
        expires_in_hours=-1,
    )

    sa = _new_session(db_session)
    sb = _new_session(db_session)
    from app.services.pharmacy_response_service import PharmacyResponseService
    from app.services.request_expiration_service import RequestExpirationService
    # Interleave: read the request (active+expired) in both, then act.
    prs = PharmacyResponseService(sa)
    es = RequestExpirationService(sb)
    patient = sa.get(User, p.id)
    outcomes = {}
    try:
        # Phase 17 — the request is past its deadline so the accept guard
        # rejects before any UPDATE (400 "has expired").
        prs.accept_response(r1_id, patient)
        outcomes["accept"] = "ok"
    except Exception as e:
        outcomes["accept"] = ("err", getattr(e, "status_code", type(e).__name__))
    try:
        n = es.expire_requests()
        outcomes["expire"] = ("ok", n)
    except Exception as e:
        outcomes["expire"] = ("err", str(e))
    sa.close(); sb.close()

    db_session.expire_all()
    final = db_session.get(MedicationRequest, uuid.UUID(req_id))
    # The accept is rejected (request is past deadline); expire wins.
    assert final.status == "expired", final.status
    _cleanup_users(db_session, p, ph1, ph2)


# ----------------------------------------------------------------------
# duplicate-response: the DB unique constraint is the real guard. Two
# pharmacist-creates racing must yield exactly one row.
# ----------------------------------------------------------------------

def test_duplicate_response_db_constraint_enforced(db_session):
    """The DB unique constraint (uq_response_request_pharmacist) raises
    IntegrityError when a duplicate (request_id, pharmacist_id) is inserted.
    This validates the constraint exists at the database level — the service's
    IntegrityError → 409 handling depends on this guard."""
    from sqlalchemy.exc import IntegrityError
    from app.repositories.pharmacy_response_repository import PharmacyResponseRepository

    p, ph1, ph2 = _make_users(db_session)
    req_id, _, _ = _seed_request_two_responses(
        db_session, patient_id=p.id, ph1_id=ph1.id, ph2_id=ph2.id
    )

    # Clear ph1's seeded response so we start fresh
    db_session.query(PharmacyResponse).filter(
        PharmacyResponse.pharmacist_id == ph1.id
    ).delete()
    db_session.commit()
    db_session.expire_all()

    repo = PharmacyResponseRepository(db_session)
    r1 = PharmacyResponse(
        request_id=uuid.UUID(req_id),
        pharmacist_id=ph1.id,
        response_status="YES",
    )
    repo.create(r1)  # first insert succeeds
    db_session.commit()

    r2 = PharmacyResponse(
        request_id=uuid.UUID(req_id),
        pharmacist_id=ph1.id,
        response_status="NO",
    )
    with pytest.raises(IntegrityError):
        repo.create(r2)
    # The failed flush put the session in a pending-rollback state.
    # Roll back so the session is usable for the count query below.
    db_session.rollback()

    # Only one row exists
    count = db_session.query(PharmacyResponse).filter(
        PharmacyResponse.pharmacist_id == ph1.id
    ).count()
    assert count == 1

    _cleanup_users(db_session, p, ph1, ph2)


def test_duplicate_response_blocked(client, db_session):
    """Same pharmacist cannot create two responses for one request.

    The service check is a TOCTOU; the DB unique constraint
    uq_response_request_pharmacist is the source of truth. We force the
    interleaving by inserting a row directly, then calling the service.
    """
    from app.models.user import User

    p, ph1, ph2 = _make_users(db_session)
    req_id, _, _ = _seed_request_two_responses(
        db_session, patient_id=p.id, ph1_id=ph1.id, ph2_id=ph2.id
    )
    # Remove the seeded ph1 response so ph1 has not yet responded.
    db_session.query(PharmacyResponse).filter(
        PharmacyResponse.pharmacist_id == ph1.id
    ).delete()
    db_session.commit()

    # Another caller (session B) inserts ph1's response first.
    sb = _new_session(db_session)
    from app.services.pharmacy_response_service import PharmacyResponseService
    pb = PharmacyResponseService(sb)
    pharm_b = sb.get(User, ph1.id)
    pb.respond_to_request(req_id, pharm_b, "YES")
    sb.close()

    # Now session A (the racing caller) tries to respond for ph1 too.
    sa = _new_session(db_session)
    pa = PharmacyResponseService(sa)
    pharm_a = sa.get(User, ph1.id)
    try:
        pa.respond_to_request(req_id, pharm_a, "YES")
        raise AssertionError("duplicate response should have been rejected")
    except Exception as e:
        assert getattr(e, "status_code", None) == 409, e
    sa.close()

    count = db_session.query(PharmacyResponse).filter(
        PharmacyResponse.pharmacist_id == ph1.id
    ).count()
    assert count == 1, f"unique constraint leaked: {count} rows"
    _cleanup_users(db_session, p, ph1, ph2)
