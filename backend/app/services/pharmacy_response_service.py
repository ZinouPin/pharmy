from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.timeutil import to_aware_utc, utcnow
from app.models.pharmacist_profile import PharmacistProfile
from app.models.pharmacy_response import PharmacyResponse
from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacy_response_repository import PharmacyResponseRepository
from app.schemas.pharmacy_response import (
    AcceptResponseResult,
    PatientRequestResponses,
    PatientResponseItem,
    PharmacyResponseRead,
)
from app.services.audit_log_service import (
    ENTITY_MEDICATION_REQUEST,
    ENTITY_PHARMACY_RESPONSE,
    AuditLogService,
)
from app.services.medication_request_service import (
    ACCEPTANCE_CANCELLED_TITLE,
    MedicationRequestService,
)
from app.services.notification_service import (
    TYPE_ACCEPTANCE_CANCELLED,
    TYPE_ACCEPTANCE_PENDING,
    TYPE_FULFILLMENT_CONFIRMED,
    TYPE_RESPONSE_RECEIVED,
    NotificationService,
)

# Valid response values (defensive; the schema already enforces Literal["YES","NO"])
VALID_RESPONSE_STATUSES = {"YES", "NO"}


class PharmacyResponseService:
    """Orchestrates pharmacist responses to medication requests."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = PharmacyResponseRepository(db)
        self.request_repo = MedicationRequestRepository(db)
        # Phase 17 — the medication-request service now owns the actual state
        # transitions for accept / cancel / confirm. The response service is
        # a thin orchestrator that locates the response + request and forwards.
        self.request_service = MedicationRequestService(db)
        self.audit = AuditLogService(db)

    def respond_to_request(
        self,
        request_id: str,
        pharmacist: User,
        response_status: str,
    ) -> PharmacyResponse:
        # 1. Request must exist
        request = self.request_repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Request must be active AND not expired (both are "no longer active" -> 409)
        if request.status != "active" or to_aware_utc(request.expires_at) <= utcnow():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Medication request is no longer active",
            )

        # 3. Pharmacist can respond only once (the DB also enforces this via
        #    uq_response_request_pharmacist; this gives a clean 409 instead of a
        #    raw IntegrityError leaking to the client).
        existing = self.repo.get_by_request_and_pharmacist(
            request_id, str(pharmacist.id)
        )
        if existing is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You have already responded to this request",
            )

        # 5. Validate status (defensive; schema already constrains this)
        if response_status not in VALID_RESPONSE_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="response_status must be 'YES' or 'NO'.",
            )

        # 6. Create the response row.  The DB unique constraint
        #    (uq_response_request_pharmacist) is the source of truth; if a
        #    concurrent request raced past the pre-check above, this INSERT
        #    will raise IntegrityError.  Catch it, roll back, and return a
        #    clean 409 so the client never sees a 500.
        response = PharmacyResponse(
            request_id=request.id,
            pharmacist_id=pharmacist.id,
            response_status=response_status,
        )
        response.created_at = utcnow()
        try:
            created = self.repo.create(response)
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="You have already responded to this request",
            )

        # 7. Commit the response row FIRST, before any notification
        #    fan-out. The patient's SSE-triggered refetch must never read
        #    pre-commit state: the notification (and its SSE frame) fires
        #    below, and any refetch it triggers has to see this row.
        #    Failure semantics are strictly safer than the old
        #    notify-then-commit order (which could emit a ghost
        #    notification for a rolled-back response): a crash after
        #    this commit leaves a durable response whose notification
        #    is healed by the client's existing polling safety net.
        self.db.commit()

        # 8. Side-effect: notify the request owner when a pharmacist responds.
        #    Best-effort (never breaks the response if the notifications table
        #    is unavailable); see NotificationService.notify_user. The title and
        #    message reflect the pharmacist's answer (YES vs NO).
        #    ``data.request_id`` lets the client invalidate exactly this
        #    request's queries instead of the whole request cache.
        notifier = NotificationService(self.db)
        target = {"request_id": str(request.id)}
        if response_status == "YES":
            notifier.notify_user(
                user_id=request.patient_id,
                type_=TYPE_RESPONSE_RECEIVED,
                title="Medication Available",
                message="A pharmacy responded YES to your request.",
                data=target,
            )
        else:  # response_status == "NO"
            notifier.notify_user(
                user_id=request.patient_id,
                type_=TYPE_RESPONSE_RECEIVED,
                title="Medication Unavailable",
                message="A pharmacy responded NO to your request.",
                data=target,
            )

        # 9. Audit (best-effort; never breaks the response) + admin
        # event publish (F10 — Live Operations Feed).
        self.audit.log_action_and_publish(
            action="response_submitted",
            entity_type=ENTITY_PHARMACY_RESPONSE,
            actor_user_id=pharmacist.id,
            entity_id=created.id,
            details=f"Pharmacist submitted a '{response_status}' response.",
        )

        # Second commit for the notification + audit rows (repos are
        # transaction-neutral; they flush only — services own commits).
        self.db.commit()

        # Phase F9.1 Part 3: business metric — the response was
        # committed. The ``response_status`` label is normalised to
        # lowercase so the Grafana panels can match on the same value
        # the API returns.
        try:
            from app.core.metrics import pharmacy_responses_total

            pharmacy_responses_total.labels(
                response_status=response_status.lower(),
            ).inc()
        except Exception:  # noqa: BLE001
            pass

        return created

    def list_request_responses(
        self,
        request_id: str,
        patient: User,
    ) -> list[PharmacyResponse]:
        # Request must exist
        request = self.request_repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # Patient must own the request
        if str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this medication request.",
            )

        return self.repo.list_for_request(request_id)

    def get_request_responses(
        self, request_id: str, patient: User
    ) -> PatientRequestResponses:
        """Patient-facing view of all responses for one of their requests.

        Returns 404 for both nonexistent and non-owned requests (intentionally
        identical) so request existence is never leaked to other patients.
        Responses are ordered newest first.

        Privacy boundary: pharmacy identity (name + address) is ONLY
        revealed on YES rows — the patient needs to know which pharmacy
        fulfilled the request and where to go. NO responses are
        anonymised: the patient must not learn which pharmacy declined,
        only that *some* pharmacy couldn't fulfil. Pharmacist user-level
        identity (id, phone) is never exposed on any row.
        """
        # Existence + ownership combined into one check to avoid leaking existence.
        request = self.request_repo.get_by_id(request_id)
        if request is None or str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        rows = self.repo.list_for_request_desc(request_id)

        # Single query: load every responding pharmacist's profile in one shot
        # to avoid an N+1 over the response list. YES responses reveal the
        # pharmacy name + address; NO responses stay anonymised.
        pharmacist_ids = {r.pharmacist_id for r in rows}
        profiles_by_user: dict = {}
        if pharmacist_ids:
            profiles = (
                self.db.query(PharmacistProfile)
                .filter(PharmacistProfile.user_id.in_(pharmacist_ids))
                .all()
            )
            profiles_by_user = {p.user_id: p for p in profiles}

        items: list[PatientResponseItem] = []
        for r in rows:
            # Privacy: only YES responses expose which pharmacy replied AND
            # whether the pharmacy has the navigation perk (mirrors the
            # pharmacy_name/address gating). A NO response reveals neither
            # identity nor perk state.
            if r.response_status == "YES":
                profile = profiles_by_user.get(r.pharmacist_id)
                pharmacy_name = profile.pharmacy_name if profile is not None else None
                pharmacy_address = (
                    profile.pharmacy_address if profile is not None else None
                )
                navigation_perk_granted = (
                    profile.navigation_perk_granted if profile is not None else None
                )
            else:
                pharmacy_name = None
                pharmacy_address = None
                navigation_perk_granted = None
            items.append(
                PatientResponseItem.model_validate(
                    {
                        "id": r.id,
                        "response_status": r.response_status,
                        "created_at": r.created_at,
                        "pharmacy_name": pharmacy_name,
                        "pharmacy_address": pharmacy_address,
                        "navigation_perk_granted": navigation_perk_granted,
                    }
                )
            )

        return PatientRequestResponses(
            request_id=request.id,
            responses=items,
        )

    def accept_response(
        self, response_id: str, patient: User
    ) -> AcceptResponseResult:
        """Patient accepts one pharmacy response.

        Phase 17 — sets the request to ``pending_fulfillment`` rather than
        ``fulfilled``. The responding pharmacist must then call
        ``POST /requests/{id}/confirm-fulfillment`` to mark it fulfilled.
        The patient can roll this back via :meth:`cancel_acceptance`.
        """
        # 1. Response must exist (404 covers both missing and not-owned below)
        response = self.repo.get_by_id(response_id)
        if response is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Response not found",
            )

        # 2. Response's request must exist and belong to the patient.
        #    Combined into one 404 with the missing case so ownership/existence
        #    is never leaked to another patient.
        request = self.request_repo.get_by_id(str(response.request_id))
        if request is None or str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Response not found",
            )

        # 3. Hand off to the medication-request service for the actual
        #    transition. That service does its own atomic UPDATE guarded by
        #    status='active', so a concurrent caller (scheduler expire, or a
        #    second accept) cannot both win. It also handles notifications
        #    and audit for the patient+pharmacist pair.
        accepted = self.request_service.accept_response(
            request_id=str(request.id),
            response_id=str(response.id),
            patient=patient,
        )

        return AcceptResponseResult(
            request_id=accepted.id,
            response_id=response.id,
            status=accepted.status,
        )

    def cancel_acceptance(
        self, request_id: str, patient: User
    ) -> AcceptResponseResult:
        """Patient rolls back a pending acceptance.

        Phase 17 — moves the request from ``pending_fulfillment`` back to
        ``active`` and clears ``accepted_response_id``. The previously-accepted
        pharmacist is notified. Idempotent at the service layer: a request not
        in ``pending_fulfillment`` raises 409 with a clear message.
        """
        cancelled = self.request_service.cancel_acceptance(
            request_id=request_id,
            patient=patient,
        )
        return AcceptResponseResult(
            request_id=cancelled.id,
            # Response id is no longer linked, but the original spec shape
            # requires a response id; mirror the request id so callers that
            # only log the result have a stable handle.
            response_id=cancelled.accepted_response_id or cancelled.id,
            status=cancelled.status,
        )

    def get_my_response(
        self, request_id: str, pharmacist: User
    ) -> PharmacyResponse | None:
        """Return the authenticated pharmacist's own response to a request, or
        ``None`` if they haven't responded.

        This is the single source of truth for "did I respond?" / "what was my
        response id?" on the pharmacist side. The React Query cache may have
        the answer from the same-session POST, but a hard reload (or another
        tab) needs the server to confirm. Returns ``None`` when the request
        doesn't exist OR the pharmacist hasn't responded — we deliberately
        don't 404, because the pharmacist UI uses this to decide whether to
        render the response controls vs. nothing.
        """
        # Touch the request so the endpoint is reachable for any approved
        # pharmacist (privacy-safe: we only ever look up THIS pharmacist's own
        # response by (request_id, pharmacist_id)).
        request = self.request_repo.get_by_id(request_id)
        if request is None:
            return None
        return self.repo.get_by_request_and_pharmacist(
            request_id, str(pharmacist.id)
        )

    def cancel_my_response(
        self, request_id: str, pharmacist: User
    ) -> PharmacyResponseRead:
        """Pharmacist withdraws their response.

        Only valid while the request is in ``pending_fulfillment`` AND the
        caller is the responding pharmacist (i.e. their response is the one
        that was accepted). After cancellation:
          * ``accepted_response_id`` is cleared
          * the request returns to ``active`` so other pharmacies can respond
          * the patient is notified
          * the cancelled response row is preserved (history) but no longer
            counts as the active acceptance

        Any other state (not pending_fulfillment, or wrong pharmacist) returns
        409 with a specific message.
        """
        # 1. Caller must have a response on this request.
        response = self.repo.get_by_request_and_pharmacist(
            request_id, str(pharmacist.id)
        )
        if response is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="You have not responded to this request.",
            )

        # 2. Request must be in pending_fulfillment (the only state where
        #    "the accepted pharmacist backs out" makes sense).
        request = self.request_repo.get_by_id(str(response.request_id))
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )
        if request.status != "pending_fulfillment":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cancellation is only valid while the request is waiting "
                    "on pharmacist confirmation."
                ),
            )

        # 3. Defence in depth: the accepted response id must match this row.
        #    (If somehow another response became the accepted one between the
        #    pharmacist's previous response and now, this catches it.)
        if str(request.accepted_response_id) != str(response.id):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Another response is currently the accepted one; you "
                    "cannot cancel your response."
                ),
            )

        # 4. Atomic rollback to active. Re-uses clear_acceptance_atomic from
        #    the medication-request repo (guard: status='pending_fulfillment').
        rolled_back = self.request_repo.clear_acceptance_atomic(request.id)
        if rolled_back == 0:
            self.db.flush()
            fresh = self.request_repo.get_by_id(str(request.id))
            if fresh is not None and fresh.status == "fulfilled":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "The pharmacy already confirmed fulfilment. The "
                        "request is fulfilled."
                    ),
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cancellation is only valid while the request is waiting "
                    "on pharmacist confirmation."
                ),
            )

        # 5. Refresh + side-effects.
        self.db.flush()
        cancelled = self.request_repo.get_by_id(str(request.id))

        # Notify the patient the request is open again.
        NotificationService(self.db).notify_user(
            user_id=request.patient_id,
            type_=TYPE_ACCEPTANCE_CANCELLED,
            title=ACCEPTANCE_CANCELLED_TITLE,
            message=(
                "The pharmacy couldn't fulfil your prescription. Your "
                "request is open again for other pharmacies."
            ),
        )

        # Audit (best-effort).
        self.audit.log_action(
            action="acceptance_cancelled_by_pharmacist",
            entity_type=ENTITY_PHARMACY_RESPONSE,
            actor_user_id=pharmacist.id,
            entity_id=response.id,
            details=(
                f"Pharmacist withdrew response {response.id} from request "
                f"{request.id}; request reopened to active."
            ),
        )

        self.db.commit()
        return PharmacyResponseRead.model_validate(response)
