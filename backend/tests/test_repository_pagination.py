"""Repository pagination tests for unbounded .all() fixes (ENG-011)."""
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.models.medication_request import MedicationRequest
from app.models.pharmacy_response import PharmacyResponse
from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.core.security import hash_password


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _patient(db_session, tag=1):
    counter = getattr(_patient, "counter", {"i": 0})
    counter["i"] += 1
    u = User(name="Patient", phone=f"0900003{counter['i']:03d}",
             password_hash=hash_password("x"), role="patient",
             status="active", token_version=0)
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    _patient.counter = counter
    return u


def _pharmacist(db_session, tag=1):
    counter = getattr(_pharmacist, "counter", {"i": 0})
    counter["i"] += 1
    u = User(name="Pharm", phone=f"0900003{counter['i']:03d}",
             password_hash=hash_password("x"), role="pharmacist",
             status="approved", token_version=0)
    db_session.add(u); db_session.commit(); db_session.refresh(u)
    _pharmacist.counter = counter
    return u


def _request(db_session, patient, status="active", **kw):
    r = MedicationRequest(
        patient_id=patient.id,
        image_path="medication_requests/x.png",
        description=kw.get("description", "test"),
        status=status,
        expires_at=kw.get("expires_at", datetime.now(timezone.utc) + timedelta(hours=1)),
        extension_count=0,
    )
    db_session.add(r); db_session.flush()
    return r


def _response(db_session, pharmacist, request):
    r = PharmacyResponse(
        request_id=request.id,
        pharmacist_id=pharmacist.id,
        response_status="YES",
    )
    db_session.add(r); db_session.flush()
    return r


# ---------------------------------------------------------------------------
# list_by_patient
# ---------------------------------------------------------------------------

class TestListByPatient:
    def test_returns_all_by_default(self, db_session):
        pat = _patient(db_session)
        reqs = [_request(db_session, pat) for _ in range(5)]
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.list_by_patient(pat.id)
        assert len(result) == 5

    def test_limit(self, db_session):
        pat = _patient(db_session)
        reqs = [_request(db_session, pat) for _ in range(10)]
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.list_by_patient(pat.id, limit=3)
        assert len(result) == 3

    def test_skip(self, db_session):
        pat = _patient(db_session)
        reqs = [_request(db_session, pat) for _ in range(5)]
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        all_ = repo.list_by_patient(pat.id, limit=100)
        skipped = repo.list_by_patient(pat.id, skip=2, limit=100)
        assert len(skipped) == 3
        assert skipped[0].id == all_[2].id

    def test_skip_past_end(self, db_session):
        pat = _patient(db_session)
        reqs = [_request(db_session, pat) for _ in range(3)]
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        assert repo.list_by_patient(pat.id, skip=10, limit=5) == []


# ---------------------------------------------------------------------------
# list_history_for_patient
# ---------------------------------------------------------------------------

class TestListHistoryForPatient:
    def test_returns_terminal_only(self, db_session):
        pat = _patient(db_session)
        _request(db_session, pat, status="active")
        t1 = _request(db_session, pat, status="fulfilled")
        t2 = _request(db_session, pat, status="expired")
        t3 = _request(db_session, pat, status="cancelled")
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.list_history_for_patient(pat.id)
        assert len(result) == 3
        assert {r.id for r in result} == {t1.id, t2.id, t3.id}

    def test_limit(self, db_session):
        pat = _patient(db_session)
        for _ in range(10):
            _request(db_session, pat, status="fulfilled")
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        assert len(repo.list_history_for_patient(pat.id, limit=3)) == 3

    def test_skip(self, db_session):
        pat = _patient(db_session)
        for _ in range(5):
            _request(db_session, pat, status="fulfilled")
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        all_ = repo.list_history_for_patient(pat.id, limit=100)
        skipped = repo.list_history_for_patient(pat.id, skip=2, limit=100)
        assert len(skipped) == 3
        assert skipped[0].id == all_[2].id


# ---------------------------------------------------------------------------
# list_history_for_pharmacist
# ---------------------------------------------------------------------------

class TestListHistoryForPharmacist:
    def test_returns_responded_requests(self, db_session):
        pat = _patient(db_session)
        pharm = _pharmacist(db_session)
        r1 = _request(db_session, pat)
        r2 = _request(db_session, pat)
        _response(db_session, pharm, r1)
        _response(db_session, pharm, r2)
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.list_history_for_pharmacist(pharm.id)
        assert len(result) == 2

    def test_limit(self, db_session):
        pat = _patient(db_session)
        pharm = _pharmacist(db_session)
        for _ in range(10):
            r = _request(db_session, pat)
            _response(db_session, pharm, r)
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        assert len(repo.list_history_for_pharmacist(pharm.id, limit=3)) == 3

    def test_skip(self, db_session):
        pat = _patient(db_session)
        pharm = _pharmacist(db_session)
        for _ in range(5):
            r = _request(db_session, pat)
            _response(db_session, pharm, r)
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        all_ = repo.list_history_for_pharmacist(pharm.id, limit=100)
        skipped = repo.list_history_for_pharmacist(pharm.id, skip=2, limit=100)
        assert len(skipped) == 3
        assert skipped[0].id == all_[2].id

    def test_dedup_when_two_pharmacists_respond_to_same_request(self, db_session):
        """Two pharmacists responding to the same request — each pharmacist's
        history gets exactly ONE row (no duplicate from JOIN)."""
        pat = _patient(db_session)
        pharm_a = _pharmacist(db_session)
        pharm_b = _pharmacist(db_session)
        req = _request(db_session, pat)
        _response(db_session, pharm_a, req)
        _response(db_session, pharm_b, req)
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        # Each pharmacist sees the request exactly once in their history
        assert len(repo.list_history_for_pharmacist(pharm_a.id)) == 1
        assert len(repo.list_history_for_pharmacist(pharm_b.id)) == 1


# ---------------------------------------------------------------------------
# list_active
# ---------------------------------------------------------------------------

class TestListActive:
    def test_returns_active_unexpired_only(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        active = _request(db_session, pat, status="active",
                          expires_at=now + timedelta(hours=1))
        _request(db_session, pat, status="active",
                 expires_at=now - timedelta(hours=1))  # expired
        _request(db_session, pat, status="fulfilled")
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.list_active(now)
        assert len(result) == 1
        assert result[0].id == active.id

    def test_limit(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        for _ in range(10):
            _request(db_session, pat, status="active",
                     expires_at=now + timedelta(hours=1))
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        assert len(repo.list_active(now, limit=3)) == 3

    def test_skip(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        for _ in range(5):
            _request(db_session, pat, status="active",
                     expires_at=now + timedelta(hours=1))
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        all_ = repo.list_active(now, limit=100)
        skipped = repo.list_active(now, skip=2, limit=100)
        assert len(skipped) == 3
        assert skipped[0].id == all_[2].id


# ---------------------------------------------------------------------------
# get_expired_active_requests
# ---------------------------------------------------------------------------

class TestGetExpiredActiveRequests:
    def test_returns_expired_only(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        expired = _request(db_session, pat, status="active",
                           expires_at=now - timedelta(hours=1))
        _request(db_session, pat, status="active",
                 expires_at=now + timedelta(hours=1))  # still active
        _request(db_session, pat, status="fulfilled")
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.get_expired_active_requests(now)
        assert len(result) == 1
        assert result[0].id == expired.id

    def test_batch_size_limits_results(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        for _ in range(10):
            _request(db_session, pat, status="active",
                     expires_at=now - timedelta(hours=1))
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.get_expired_active_requests(now, batch_size=3)
        assert len(result) == 3

    def test_batch_size_default_is_large(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        for _ in range(5):
            _request(db_session, pat, status="active",
                     expires_at=now - timedelta(hours=1))
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        result = repo.get_expired_active_requests(now)
        assert len(result) == 5


# ---------------------------------------------------------------------------
# count_expired / count_active_unexpired consistency (Phase 17 reconciliation)
# ---------------------------------------------------------------------------

class TestCountBucketsReconcile:
    """active + fulfilled + expired + cancelled must equal total, including
    stale pending_fulfillment rows between scheduler ticks.

    Regression for count_expired: previously a pending_fulfillment request past
    its deadline was counted by NEITHER count_active_unexpired (excluded by
    expires_at > now) NOR count_expired (status wasn't 'active'/'expired'),
    so the buckets didn't sum to total.
    """

    def test_stale_pending_fulfillment_counts_as_expired(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        # A pending_fulfillment request whose deadline already passed.
        _request(
            db_session, pat, status="pending_fulfillment",
            expires_at=now - timedelta(hours=1),
        )
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        assert repo.count_total(str(pat.id)) == 1
        assert repo.count_active_unexpired(str(pat.id), now) == 0
        assert repo.count_expired(str(pat.id), now) == 1  # reconciles the bucket

    def test_buckets_sum_to_total_across_statuses(self, db_session):
        pat = _patient(db_session)
        now = datetime.now(timezone.utc)
        future = now + timedelta(hours=1)
        past = now - timedelta(hours=1)
        _request(db_session, pat, status="active", expires_at=future)            # active
        _request(db_session, pat, status="pending_fulfillment", expires_at=future)  # active
        _request(db_session, pat, status="fulfilled", expires_at=future)         # fulfilled
        _request(db_session, pat, status="cancelled", expires_at=future)         # cancelled
        _request(db_session, pat, status="expired", expires_at=past)             # expired
        _request(db_session, pat, status="active", expires_at=past)              # expired (stale)
        _request(db_session, pat, status="pending_fulfillment", expires_at=past) # expired (stale)
        db_session.commit()
        repo = MedicationRequestRepository(db_session)
        pid = str(pat.id)
        active = repo.count_active_unexpired(pid, now)
        fulfilled = repo.count_by_status(pid, "fulfilled")
        expired = repo.count_expired(pid, now)
        cancelled = repo.count_by_status(pid, "cancelled")
        total = repo.count_total(pid)
        # active(2) + fulfilled(1) + expired(3) + cancelled(1) == total(7)
        assert active == 2
        assert fulfilled == 1
        assert expired == 3
        assert cancelled == 1
        assert active + fulfilled + expired + cancelled == total
