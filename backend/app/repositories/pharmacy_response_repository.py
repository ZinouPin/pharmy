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
