from sqlalchemy import func
from sqlalchemy.orm import Session

from app.models.pharmacy_response import PharmacyResponse
from app.repositories._uuidutil import to_uuid


class PharmacyResponseRepository:
    """Database access layer for PharmacyResponse. No business logic.

    Transaction-neutral: write methods only ``add()``/``flush()``. The owning
    SERVICE is responsible for ``commit()``/``rollback()`` so a single business
    operation maps to exactly one transaction (see Phase 8).
    """

    def __init__(self, db: Session) -> None:
        self.db = db

    def create(self, response: PharmacyResponse) -> PharmacyResponse:
        self.db.add(response)
        self.db.flush()
        return response

    def get_by_request_and_pharmacist(
        self,
        request_id,
        pharmacist_id,
    ) -> PharmacyResponse | None:
        rid = to_uuid(request_id)
        phid = to_uuid(pharmacist_id)
        return (
            self.db.query(PharmacyResponse)
            .filter(
                PharmacyResponse.request_id == rid,
                PharmacyResponse.pharmacist_id == phid,
            )
            .first()
        )

    def get_by_id(self, response_id) -> PharmacyResponse | None:
        rid = to_uuid(response_id)
        if rid is None:
            return None
        return (
            self.db.query(PharmacyResponse)
            .filter(PharmacyResponse.id == rid)
            .first()
        )

    def list_for_request(self, request_id) -> list[PharmacyResponse]:
        rid = to_uuid(request_id)
        return (
            self.db.query(PharmacyResponse)
            .filter(PharmacyResponse.request_id == rid)
            .order_by(PharmacyResponse.created_at.asc())
            .all()
        )

    def list_for_request_desc(self, request_id) -> list[PharmacyResponse]:
        """Responses for a request, newest first (created_at DESC). ORM objects only."""
        rid = to_uuid(request_id)
        return (
            self.db.query(PharmacyResponse)
            .filter(PharmacyResponse.request_id == rid)
            .order_by(PharmacyResponse.created_at.desc())
            .all()
        )

    def delete_for_request(self, request_id) -> int:
        """Delete every response attached to a request (flush only; caller commits).

        Defence-in-depth: production Postgres already cascades these on request
        deletion (migration b4c5d6e7f8a9), but the policy lives in the migration,
        not the model — so test databases (created from metadata) and any
        environment without the migration applied would otherwise leak orphaned
        rows. Explicit deletion is correct everywhere.
        """
        rid = to_uuid(request_id)
        result = (
            self.db.query(PharmacyResponse)
            .filter(PharmacyResponse.request_id == rid)
            .delete(synchronize_session=False)
        )
        self.db.flush()
        return result

    # --- aggregate counts (dashboard) ---

    def count_by_pharmacist(self, pharmacist_id) -> int:
        phid = to_uuid(pharmacist_id)
        return (
            self.db.query(func.count(PharmacyResponse.id))
            .filter(PharmacyResponse.pharmacist_id == phid)
            .scalar()
            or 0
        )

    def count_by_pharmacist_and_status(
        self, pharmacist_id, response_status: str
    ) -> int:
        phid = to_uuid(pharmacist_id)
        return (
            self.db.query(func.count(PharmacyResponse.id))
            .filter(
                PharmacyResponse.pharmacist_id == phid,
                PharmacyResponse.response_status == response_status,
            )
            .scalar()
            or 0
        )

    # --- admin operations dashboard (F10) ---

    def count_global_by_status(self, response_status: str) -> int:
        """Global count of responses with the given status (YES/NO)."""
        return (
            self.db.query(func.count(PharmacyResponse.id))
            .filter(PharmacyResponse.response_status == response_status)
            .scalar()
            or 0
        )

    def top_pharmacies(
        self,
        date_from,
        date_to,
        sort_by: str = "volume",
        limit: int = 10,
    ) -> list[dict]:
        """Leaderboard of approved pharmacists by the chosen metric.

        ``sort_by`` is one of:
          * ``volume`` — total responses in the window
          * ``fulfillment_rate`` — distinct fulfilled requests / distinct
            responded-to requests (NULL when no responses, sorted last)
          * ``speed`` — mean seconds from request creation to first
            response (NULL when no responses, sorted last)
          * ``acceptance_rate`` — distinct YES responses / distinct
            requests responded to (NULL when no responses, sorted last)

        Returns a list of dicts with the pharmacy user_id, display
        name, the metric value, and a count of total responses in the
        window. Single GROUP BY query — no N+1. The pharmacy display
        name resolution happens in the service via a batched
        :func:`UserRepository.get_many_by_id` lookup.
        """
        from sqlalchemy import case, select
        from app.models.medication_request import MedicationRequest
        from app.models.user import User

        # Base: every (pharmacy, request) pair in the date window. The
        # medication_requests.created_at is the request creation time,
        # which is what the pharmacist SLA measures.
        base = (
            select(
                PharmacyResponse.pharmacist_id.label("pharmacist_id"),
                func.count(PharmacyResponse.id).label("total_responses"),
                func.sum(
                    case((PharmacyResponse.response_status == "YES", 1), else_=0)
                ).label("yes_count"),
                func.count(func.distinct(PharmacyResponse.request_id)).label(
                    "distinct_requests"
                ),
            )
            .join(
                MedicationRequest,
                MedicationRequest.id == PharmacyResponse.request_id,
            )
            .where(
                MedicationRequest.created_at >= date_from,
                MedicationRequest.created_at <= date_to,
            )
            .group_by(PharmacyResponse.pharmacist_id)
        ).subquery()

        # Per-pharmacy first-response latency (mean seconds).
        first_resp = (
            select(
                PharmacyResponse.pharmacist_id.label("pharmacist_id"),
                func.avg(
                    func.extract(
                        "epoch",
                        PharmacyResponse.created_at - MedicationRequest.created_at,
                    )
                ).label("avg_speed_seconds"),
            )
            .join(
                MedicationRequest,
                MedicationRequest.id == PharmacyResponse.request_id,
            )
            .where(
                MedicationRequest.created_at >= date_from,
                MedicationRequest.created_at <= date_to,
            )
            .group_by(PharmacyResponse.pharmacist_id)
        ).subquery()

        # Per-pharmacy fulfilled count (the responses whose request
        # is now in `status='fulfilled'`).
        fulfilled = (
            select(
                PharmacyResponse.pharmacist_id.label("pharmacist_id"),
                func.count(func.distinct(PharmacyResponse.request_id)).label(
                    "fulfilled_count"
                ),
            )
            .join(
                MedicationRequest,
                MedicationRequest.id == PharmacyResponse.request_id,
            )
            .where(
                MedicationRequest.status == "fulfilled",
                MedicationRequest.created_at >= date_from,
                MedicationRequest.created_at <= date_to,
            )
            .group_by(PharmacyResponse.pharmacist_id)
        ).subquery()

        stmt = (
            select(
                base.c.pharmacist_id,
                base.c.total_responses,
                base.c.yes_count,
                base.c.distinct_requests,
                first_resp.c.avg_speed_seconds,
                fulfilled.c.fulfilled_count,
            )
            .select_from(
                base.outerjoin(
                    first_resp, base.c.pharmacist_id == first_resp.c.pharmacist_id
                ).outerjoin(
                    fulfilled, base.c.pharmacist_id == fulfilled.c.pharmacist_id
                )
            )
        )

        if sort_by == "fulfillment_rate":
            # NULL-safe: pharmacists with no fulfilled requests are
            # sorted last (SQLAlchemy emits NULLS LAST automatically
            # for descending sort on Postgres + SQLite 3.30+).
            stmt = stmt.order_by(
                (fulfilled.c.fulfilled_count / base.c.distinct_requests).desc().nullslast(),
                base.c.total_responses.desc(),
            )
        elif sort_by == "speed":
            stmt = stmt.order_by(
                first_resp.c.avg_speed_seconds.asc().nullslast(),
                base.c.total_responses.desc(),
            )
        elif sort_by == "acceptance_rate":
            stmt = stmt.order_by(
                (base.c.yes_count / base.c.distinct_requests).desc().nullslast(),
                base.c.total_responses.desc(),
            )
        else:  # volume (default)
            stmt = stmt.order_by(base.c.total_responses.desc())

        stmt = stmt.limit(limit)
        rows = self.db.execute(stmt).all()
        return [
            {
                "pharmacist_id": row.pharmacist_id,
                "total_responses": int(row.total_responses or 0),
                "yes_responses": int(row.yes_count or 0),
                "distinct_requests": int(row.distinct_requests or 0),
                "avg_response_seconds": (
                    float(row.avg_speed_seconds)
                    if row.avg_speed_seconds is not None
                    else None
                ),
                "fulfilled_count": int(row.fulfilled_count or 0),
            }
            for row in rows
        ]
