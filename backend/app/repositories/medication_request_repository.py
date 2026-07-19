import re
from datetime import datetime, timezone

from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.models.medication_request import MedicationRequest
from app.models.pharmacy_response import PharmacyResponse
from app.repositories._uuidutil import to_uuid


def _apply_wilaya_filter(query, pharmacist_wilaya_codes: list[str] | None):
    """Scope a MedicationRequest query to requests that share at least one
    wilaya with the pharmacist's set.

    Implementation: a request is matched if the comma-separated
    ``wilaya_codes`` column contains any of the pharmacist's codes. We
    emit one ``LIKE '%,code,%'`` predicate per code, OR'd together, and
    guard the whole thing with ``wilaya_codes != ''`` so legacy empty
    rows are never matched (fail-closed by design).

    Works on Postgres and SQLite because the column is a plain
    ``String`` and the predicate is portable. Returns the query (mutated)
    so the caller can keep chaining.
    """
    if not pharmacist_wilaya_codes:
        # No viewer codes → no filter (callers handle scope explicitly).
        return query
    predicates = [
        MedicationRequest.wilaya_codes.like(f"%,{code},%", escape="\\")
        for code in pharmacist_wilaya_codes
    ]
    return query.filter(
        MedicationRequest.wilaya_codes != "",
        or_(*predicates),
    )


def _escape_like_pattern(value: str) -> str:
    r"""Escape SQL LIKE special characters (``%``, ``_``, ``\``) in user input.

    Used together with SQLAlchemy's ``escape="\\"`` flag so each special
    character is treated as a literal during a LIKE search. Keeps the search
    substring semantics (the caller still wraps the result in ``%...%``).
    """
    return re.sub(r"([%_\\])", r"\\\1", value)


class MedicationRequestRepository:
    """Database access layer for MedicationRequest. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``/``refresh()``.
    The owning SERVICE is responsible for ``commit()``/``rollback()`` so a single
    business operation maps to exactly one transaction (see Phase 8).
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(self, request: MedicationRequest) -> MedicationRequest:
        self.db.add(request)
        self.db.flush()
        return request

    def delete(self, request: MedicationRequest) -> None:
        """Remove a request row (flush only; caller commits).

        The DB's ON DELETE CASCADE on pharmacy_responses.request_id
        (migration b4c5d6e7f8a9) automatically removes every response on this
        request; the ORM does not manage that cascade.
        """
        self.db.delete(request)
        self.db.flush()

    def get_by_id(self, request_id) -> MedicationRequest | None:
        rid = to_uuid(request_id)
        if rid is None:
            return None
        return (
            self.db.query(MedicationRequest)
            .filter(MedicationRequest.id == rid)
            .first()
        )

    def list_by_patient(
        self, patient_id, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequest]:
        pid = to_uuid(patient_id)
        return (
            self.db.query(MedicationRequest)
            .filter(MedicationRequest.patient_id == pid)
            .order_by(MedicationRequest.created_at.desc())
            .offset(skip)
            .limit(limit)
            .all()
        )

    def list_history_for_patient(
        self, patient_id, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequest]:
        """Requests owned by the patient with a TERMINAL status (fulfilled /
        expired / cancelled), newest first.

        ``active`` and ``pending_fulfillment`` are intentionally excluded:
        those are still in-flight and belong on the patient's active-requests
        screen, not history.
        """
        pid = to_uuid(patient_id)
        return (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.patient_id == pid,
                MedicationRequest.status.in_(("fulfilled", "expired", "cancelled")),
            )
            .order_by(MedicationRequest.created_at.desc())
            .offset(skip)
            .limit(limit)
            .all()
        )

    def list_history_for_pharmacist(
        self, pharmacist_id, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequest]:
        """Distinct medication requests the pharmacist has responded to.

        Joined through pharmacy_responses; any request status included.
        Newest request first.
        """
        phid = to_uuid(pharmacist_id)
        return (
            self.db.query(MedicationRequest)
            .join(
                PharmacyResponse,
                PharmacyResponse.request_id == MedicationRequest.id,
            )
            .filter(PharmacyResponse.pharmacist_id == phid)
            .distinct()
            .order_by(MedicationRequest.created_at.desc())
            .offset(skip)
            .limit(limit)
            .all()
        )

    def list_active(
        self,
        now: datetime,
        skip: int = 0,
        limit: int = 100,
        pharmacist_wilaya_codes: list[str] | None = None,
    ) -> list[MedicationRequest]:
        """Active, non-expired requests, newest first.

        ``pharmacist_wilaya_codes``, when provided, scopes the result to
        requests whose ``wilaya_codes`` share at least one code with the
        pharmacist's. A ``None`` or empty list disables the filter (used
        for the scheduler's batch expiration, which doesn't care about
        pharmacy scope).

        The matching is implemented as a portable ``LIKE '%,code,%'``
        over the comma-separated column. We OR the per-code predicates
        so a request matches if ANY of the pharmacist's codes is in the
        request's set. Works identically on Postgres and SQLite.
        """
        q = self.db.query(MedicationRequest).filter(
            MedicationRequest.status == "active",
            MedicationRequest.expires_at > now,
        )
        q = _apply_wilaya_filter(q, pharmacist_wilaya_codes)
        return (
            q.order_by(MedicationRequest.created_at.desc())
            .offset(skip)
            .limit(limit)
            .all()
        )

    def get_active_requests(
        self, skip: int, limit: int
    ) -> list[MedicationRequest]:
        """Active, non-expired requests, newest first, paginated. ORM objects only."""
        now = datetime.now(timezone.utc)
        return (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.status == "active",
                MedicationRequest.expires_at > now,
            )
            .order_by(MedicationRequest.created_at.desc())
            .offset(skip)
            .limit(limit)
            .all()
        )

    def count_active_requests(self) -> int:
        """Total count of active, non-expired requests (for pagination metadata)."""
        now = datetime.now(timezone.utc)
        return (
            self.db.query(func.count(MedicationRequest.id))
            .filter(
                MedicationRequest.status == "active",
                MedicationRequest.expires_at > now,
            )
            .scalar()
            or 0
        )

    def mark_fulfilled_atomic(
        self,
        request_id,
        accepted_response_id,
    ) -> int:
        """Atomically transition an ACTIVE request to fulfilled.

        Phase 14 (C1 fix) — single conditional UPDATE, no SELECT-then-UPDATE
        window. Returns the number of rows updated (0 or 1):

            UPDATE medication_requests
            SET status = 'fulfilled', accepted_response_id = :rid
            WHERE id = :request_id AND status = 'active'

        Because the guard is `status='active'`, exactly one of N concurrent
        callers can win — the rest get 0 rows and the service converts that
        into a 409. The accepted_response_id of an already-fulfilled request
        can never be overwritten (M1 immutability), since the WHERE clause
        excludes fulfilled rows. Flush-only; the caller owns the commit.
        """
        from sqlalchemy import update

        rid = to_uuid(request_id)
        aid = to_uuid(accepted_response_id)
        stmt = (
            update(MedicationRequest.__table__)
            .where(
                MedicationRequest.__table__.c.id == rid,
                MedicationRequest.__table__.c.status == "active",
            )
            .values(status="fulfilled", accepted_response_id=aid)
        )
        result = self.db.execute(stmt)
        return result.rowcount or 0

    def mark_pending_fulfillment_atomic(
        self,
        request_id,
        accepted_response_id,
    ) -> int:
        """Atomically transition an ACTIVE request to ``pending_fulfillment``.

        Phase 17 — patient accepted a pharmacy response. The request moves out
        of ``active`` into the new intermediate state ``pending_fulfillment``
        and only the responding pharmacist can later flip it to ``fulfilled``
        via :meth:`mark_confirmed_fulfillment_atomic`.

        Single conditional UPDATE, no SELECT-then-UPDATE window:

            UPDATE medication_requests
            SET status = 'pending_fulfillment',
                accepted_response_id = :rid
            WHERE id = :request_id AND status = 'active'

        Returns the number of rows updated (0 or 1). Zero means a concurrent
        caller (another accept, scheduler expire, or the previous single-step
        fulfill) already transitioned this request; the service converts that
        into a 409 with a specific message.

        Flush-only; the caller owns the commit.
        """
        from sqlalchemy import update

        rid = to_uuid(request_id)
        aid = to_uuid(accepted_response_id)
        stmt = (
            update(MedicationRequest.__table__)
            .where(
                MedicationRequest.__table__.c.id == rid,
                MedicationRequest.__table__.c.status == "active",
            )
            .values(status="pending_fulfillment", accepted_response_id=aid)
        )
        result = self.db.execute(stmt)
        return result.rowcount or 0

    def mark_confirmed_fulfillment_atomic(
        self,
        request_id,
        accepted_response_id,
    ) -> int:
        """Atomically transition a ``pending_fulfillment`` request to ``fulfilled``.

        Phase 17 — called via ``POST /requests/{id}/confirm-fulfillment`` by
        EITHER the responding pharmacist OR the patient who owns the request.
        The guard requires the row to still be in ``pending_fulfillment``
        AND the accepted_response_id to match the request's current value.
        Bumps ``fulfillment_cycles`` by 1; the SQL guard ``fulfillment_cycles
        < 2`` enforces the 2-confirm cap so the 3rd attempt returns 0 rows
        and the service layer surfaces a 409.

            UPDATE medication_requests
            SET status = 'fulfilled',
                fulfilled_at = now(),
                fulfilled_by_response_id = :rid,
                fulfillment_cycles = fulfillment_cycles + 1
            WHERE id = :request_id
              AND status = 'pending_fulfillment'
              AND accepted_response_id = :rid
              AND fulfillment_cycles < 2

        Returns the number of rows updated (0 or 1). Flush-only.
        """
        from sqlalchemy import update

        rid = to_uuid(request_id)
        aid = to_uuid(accepted_response_id)
        now = datetime.now(timezone.utc)
        stmt = (
            update(MedicationRequest.__table__)
            .where(
                MedicationRequest.__table__.c.id == rid,
                MedicationRequest.__table__.c.status == "pending_fulfillment",
                MedicationRequest.__table__.c.accepted_response_id == aid,
                MedicationRequest.__table__.c.fulfillment_cycles < 2,
            )
            .values(
                status="fulfilled",
                fulfilled_at=now,
                fulfilled_by_response_id=aid,
                fulfillment_cycles=MedicationRequest.__table__.c.fulfillment_cycles + 1,
            )
        )
        result = self.db.execute(stmt)
        return result.rowcount or 0

    def clear_fulfillment_atomic(self, request_id) -> int:
        """Atomically roll a ``fulfilled`` request back to ``active``.

        Called by either the responding pharmacist or the patient who owns
        the request via ``POST /requests/{id}/undo-fulfillment``. Clears
        the accepted response binding + fulfilment stamps so the request
        re-opens. Cycle count is preserved (so a request that's been
        re-confirmed once can't be re-confirmed a third time even after
        the second undo).

            UPDATE medication_requests
            SET status = 'active',
                accepted_response_id = NULL,
                fulfilled_at = NULL,
                fulfilled_by_response_id = NULL
            WHERE id = :rid AND status = 'fulfilled'

        Returns the number of rows updated (0 or 1). Flush-only.
        """
        from sqlalchemy import update

        rid = to_uuid(request_id)
        stmt = (
            update(MedicationRequest.__table__)
            .where(
                MedicationRequest.__table__.c.id == rid,
                MedicationRequest.__table__.c.status == "fulfilled",
            )
            .values(
                status="active",
                accepted_response_id=None,
                fulfilled_at=None,
                fulfilled_by_response_id=None,
            )
        )
        result = self.db.execute(stmt)
        return result.rowcount or 0

    def clear_acceptance_atomic(self, request_id) -> int:
        """Atomically roll a ``pending_fulfillment`` request back to ``active``.

        Phase 17 — patient cancels their acceptance. The guard requires the
        row to still be in ``pending_fulfillment`` so a racing confirm from
        the pharmacist (or a scheduler expire) cannot be silently overwritten.

            UPDATE medication_requests
            SET status = 'active', accepted_response_id = NULL
            WHERE id = :request_id AND status = 'pending_fulfillment'

        Returns the number of rows updated (0 or 1). Flush-only.
        """
        from sqlalchemy import update

        rid = to_uuid(request_id)
        stmt = (
            update(MedicationRequest.__table__)
            .where(
                MedicationRequest.__table__.c.id == rid,
                MedicationRequest.__table__.c.status == "pending_fulfillment",
            )
            .values(status="active", accepted_response_id=None)
        )
        result = self.db.execute(stmt)
        return result.rowcount or 0

    def update(self, request: MedicationRequest) -> MedicationRequest:
        """Persist changes on a tracked MedicationRequest object (flush only)."""
        self.db.flush()
        return request

    # --- aggregate counts (dashboard) ---

    def _base(self, patient_id):
        pid = to_uuid(patient_id)
        return self.db.query(func.count(MedicationRequest.id)).filter(
            MedicationRequest.patient_id == pid
        )

    def count_total(self, patient_id: str) -> int:
        return self._base(patient_id).scalar() or 0

    def count_by_status(self, patient_id: str, status_value: str) -> int:
        return (
            self._base(patient_id)
            .filter(MedicationRequest.status == status_value)
            .scalar()
            or 0
        )

    def count_active_unexpired(self, patient_id: str, now: datetime) -> int:
        """In-flight requests the patient still owns (active OR
        pending_fulfillment, both with ``expires_at`` in the future).

        Phase 17: ``pending_fulfillment`` is treated as in-flight for the
        per-patient active-request cap so a patient cannot post fresh
        requests while one is sitting waiting on the pharmacist. Expired
        rows (status='expired' OR past ``expires_at``) are excluded.
        """
        return (
            self._base(patient_id)
            .filter(
                MedicationRequest.status.in_(("active", "pending_fulfillment")),
                MedicationRequest.expires_at > now,
            )
            .scalar()
            or 0
        )

    def count_recent_creates_by_patient(
        self, patient_id: str, since: datetime
    ) -> int:
        """Number of requests the patient created since `since` (upload-rate window).

        Objective 4 — bounds request-creation/upload volume per patient per
        configurable window, regardless of request status (so abandoned,
        expired, or fulfilled requests still count against the rate window).
        """
        return (
            self._base(patient_id)
            .filter(MedicationRequest.created_at >= since)
            .scalar()
            or 0
        )

    def count_expired(self, patient_id: str, now: datetime) -> int:
        """Expired-bucket count for the dashboard.

        Counts a request as expired when EITHER:
          * its status is already 'expired' (the scheduler flipped it), OR
          * it's still 'active' or 'pending_fulfillment' but its deadline has
            passed (the scheduler hasn't run yet — between ticks a stale row
            is effectively expired).

        Phase 17 note: ``pending_fulfillment`` rows past their deadline are
        included here so the expired bucket reconciles with
        ``count_active_unexpired`` (which excludes them by ``expires_at > now``)
        and the total — otherwise a stale pending_fulfillment request was
        counted by NEITHER bucket, breaking ``active + fulfilled + expired +
        cancelled == total`` until the next scheduler tick.
        """
        return (
            self._base(patient_id)
            .filter(
                or_(
                    MedicationRequest.status == "expired",
                    (MedicationRequest.status.in_(("active", "pending_fulfillment")))
                    & (MedicationRequest.expires_at <= now),
                )
            )
            .scalar()
            or 0
        )

    def count_active_available(self, now: datetime) -> int:
        """Global active+unexpired count (pharmacist dashboard)."""
        return (
            self.db.query(func.count(MedicationRequest.id))
            .filter(
                MedicationRequest.status == "active",
                MedicationRequest.expires_at > now,
            )
            .scalar()
            or 0
        )

    def count_global_by_status(self, status_value: str) -> int:
        """Global count of requests by status (admin dashboard)."""
        return (
            self.db.query(func.count(MedicationRequest.id))
            .filter(MedicationRequest.status == status_value)
            .scalar()
            or 0
        )

    def count_global_active_unexpired(self, now: datetime) -> int:
        """Global count of active+unexpired requests (admin dashboard)."""
        return (
            self.db.query(func.count(MedicationRequest.id))
            .filter(
                MedicationRequest.status == "active",
                MedicationRequest.expires_at > now,
            )
            .scalar()
            or 0
        )

    def count_fulfilled_for_pharmacist(self, pharmacist_id) -> int:
        """Fulfilled medication_requests that the given pharmacist responded to.

        Joined through pharmacy_responses; distinct so a request is counted once
        even though there is exactly one response per (request, pharmacist) by
        the unique constraint.
        """
        phid = to_uuid(pharmacist_id)
        return (
            self.db.query(func.count(MedicationRequest.id.distinct()))
            .join(
                PharmacyResponse,
                PharmacyResponse.request_id == MedicationRequest.id,
            )
            .filter(
                PharmacyResponse.pharmacist_id == phid,
                MedicationRequest.status == "fulfilled",
            )
            .scalar()
            or 0
        )

    # --- expiration scheduler ---

    def get_expired_active_requests(
        self, now: datetime, batch_size: int = 10000
    ) -> list[MedicationRequest]:
        """Active or pending-fulfilment requests whose expiry has passed.

        Loads only the to-expire rows (id + patient_id are the only fields the
        scheduler consumes), bounded by ``batch_size`` so a single backlog
        sweep does not OOM. Phase 17 also expires ``pending_fulfillment`` rows
        past their deadline — the patient can re-cancel or the pharmacist can
        confirm, but if neither happens in 24h the request is auto-expired so
        the patient is not stuck.
        """
        return (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.status.in_(("active", "pending_fulfillment")),
                MedicationRequest.expires_at < now,
            )
            .limit(batch_size)
            .all()
        )

    def bulk_expire_requests(self, request_ids: list[str], now: datetime) -> int:
        """Atomically expire the given requests, guarded by current DB state.

        Single UPDATE — no SELECT-then-UPDATE window, so a request that is
        extended, fulfilled, cancelled, or moves into ``pending_fulfillment``
        between the candidate scan and this call is NOT wrongly expired.
        Phase 17 also lets pending-fulfilment rows past their deadline be
        expired in the same pass — the guard still requires the original
        status so a concurrent confirm-fulfilment cannot be clobbered.

        Equivalent SQL:

            UPDATE medication_requests
            SET status = 'expired'
            WHERE id IN (:ids)
              AND status IN ('active', 'pending_fulfillment')
              AND expires_at < :now

        Returns the number of rows updated. No commit — the caller controls the
        transaction so it can roll back on failure.
        """
        if not request_ids:
            return 0
        uuid_ids = [uid for uid in (to_uuid(i) for i in request_ids) if uid is not None]
        if not uuid_ids:
            return 0
        result = (
            self.db.query(MedicationRequest)
            .filter(
                MedicationRequest.id.in_(uuid_ids),
                MedicationRequest.status.in_(("active", "pending_fulfillment")),
                MedicationRequest.expires_at < now,
            )
            .update(
                {MedicationRequest.status: "expired"},
                synchronize_session=False,
            )
        )
        return result

    # --- search & filter ---

    def search_requests(
        self,
        *,
        search: str | None = None,
        status: str | None = None,
        created_after: datetime | None = None,
        created_before: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
        pharmacist_wilaya_codes: list[str] | None = None,
        request_type: str | None = None,
    ) -> list[MedicationRequest]:
        """Search and filter medication requests.

        Builds query incrementally; all filtering and pagination happen in SQL.
        Orders newest first.

        ``pharmacist_wilaya_codes``, when provided, scopes the result to
        requests whose ``wilaya_codes`` share at least one code with the
        pharmacist's. ``None`` or an empty list disables the filter (used
        by tests + the admin-shaped paths that don't carry a viewer).

        ``request_type``, when provided, narrows the result to one type
        ("prescription" or "medication"). The pharmacist feed uses this
        to power the "Prescription" / "Medication" tabs; ``None`` keeps
        the existing behaviour (both types returned).
        """
        query = self.db.query(MedicationRequest)

        # Type filter — single equality on the indexed request_type column.
        if request_type is not None:
            query = query.filter(MedicationRequest.request_type == request_type)

        # Default visibility: only active requests unless a specific status is requested
        if status is None:
            query = query.filter(MedicationRequest.status == "active")
        else:
            query = query.filter(MedicationRequest.status == status)

        # Case-insensitive search on description (ignore NULL descriptions).
        # The LIKE special characters (%, _, \) in the user input are escaped so
        # they match literally — e.g. "50%", "test_", "\" are treated as plain
        # text, not as wildcards. SQLAlchemy's `escape` flag emits an
        # ESCAPE clause so the database knows the escape character.
        if search is not None:
            escaped = _escape_like_pattern(search.lower())
            query = query.filter(
                MedicationRequest.description.isnot(None),
                func.lower(MedicationRequest.description).like(
                    f"%{escaped}%",
                    escape="\\",
                ),
            )

        # Date range filters
        if created_after is not None:
            query = query.filter(MedicationRequest.created_at >= created_after)
        if created_before is not None:
            query = query.filter(MedicationRequest.created_at <= created_before)

        # Wilaya intersection filter (pharmacist-scoped view).
        query = _apply_wilaya_filter(query, pharmacist_wilaya_codes)

        # Order and paginate
        query = query.order_by(MedicationRequest.created_at.desc())
        query = query.offset(offset).limit(limit)

        return query.all()
