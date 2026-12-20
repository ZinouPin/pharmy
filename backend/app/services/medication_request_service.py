import io
import logging
import threading
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.core.algeria import (
    codes_to_csv,
    csv_to_codes,
    has_intersection,
    normalise_wilaya_codes,
)
from app.core.config import settings
from app.core.timeutil import to_aware_utc, utcnow
from app.models.medication_request import MedicationRequest
from app.models.user import User
from app.repositories.medication_request_repository import MedicationRequestRepository
from app.repositories.pharmacy_response_repository import PharmacyResponseRepository
from app.repositories.user_repository import UserRepository
from app.schemas.medication_request import (
    MedicationRequestFeedItem,
    MedicationRequestPublicItem,
    MedicationRequestRead,
    PaginatedMedicationRequests,
)

from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.schemas.user import UserPublic, UserWithPhoneRead
from app.database.session import SessionLocal


def _patient_payload(patient, *, perk_on: bool) -> UserPublic | UserWithPhoneRead:
    """Build the patient payload an approved pharmacist is allowed to see.

    The patient's name is NEVER included — the pharmacist identifies the
    request by request_id and the prescription image, not by who posted.
    Phone is INCLUDED only when ``perk_on`` is True (the pharmacist's profile
    has ``phone_perk_granted=True``, read from the live session — not any
    cache — so a recent grant/revoke takes effect on this very response).
    """
    if perk_on:
        return UserWithPhoneRead(id=patient.id, phone=patient.phone)
    return UserPublic(id=patient.id)


def _patient_for_pharmacist(
    db: Session,
    pharmacist: User,
    patient_id,
) -> UserPublic | UserWithPhoneRead:
    """Build the patient payload an approved pharmacist is allowed to see.

    Single-patient convenience wrapper around :func:`_patient_payload`: reads
    the pharmacist's perk flag and the patient row from the live session.
    Used by one-off paths (history detail); the batched listing path uses
    :func:`_to_public_items` instead to avoid an N+1.
    """
    patient = UserRepository(db).get_by_id(patient_id)
    if patient is None:
        # Patient row went away between the request listing and this render —
        # never block the request listing on a phantom patient.
        return UserPublic(id=patient_id)
    profile = PharmacistProfileRepository(db).get_by_user_id(pharmacist.id)
    perk_on = bool(profile is not None and profile.phone_perk_granted)
    return _patient_payload(patient, perk_on=perk_on)


def _to_public_items(
    db: Session,
    pharmacist: User,
    rows: list[MedicationRequest],
) -> list[MedicationRequestPublicItem]:
    """Privacy-safe ORM → response shape for /requests/active & /requests/search.

    Each row is paired with its patient payload (with-phone iff the
    pharmacist holds the phone perk). The serializer selection is the privacy
    boundary — never inline the phone into a non-perked payload via mutations
    or ``model_validate`` overrides.

    Performance: the pharmacist's perk flag is resolved ONCE (not per row),
    and the distinct patients across the page are loaded in a SINGLE query
    (``get_many_by_id``) so a 100-row page costs 2 DB round-trips total
    instead of up to 200.
    """
    if not rows:
        return []
    # Resolve the perk flag once for the whole page.
    profile = PharmacistProfileRepository(db).get_by_user_id(pharmacist.id)
    perk_on = bool(profile is not None and profile.phone_perk_granted)

    # Batch-load every distinct patient on the page in one query.
    patient_ids = {r.patient_id for r in rows}
    patients_by_id = {
        str(p.id): p for p in UserRepository(db).get_many_by_id(patient_ids)
    }

    items: list[MedicationRequestPublicItem] = []
    for r in rows:
        patient = patients_by_id.get(str(r.patient_id))
        if patient is None:
            # Patient row went away between the request listing and this
            # render — never block the listing on a phantom patient.
            patient_payload: UserPublic | UserWithPhoneRead = UserPublic(
                id=r.patient_id
            )
        else:
            patient_payload = _patient_payload(patient, perk_on=perk_on)
        # Build from the ORM column values (trusted) then attach the patient
        # payload; ``model_construct`` skips validation so the missing ORM
        # ``patient`` attribute is not an issue.
        col_values = {c.name: getattr(r, c.name) for c in r.__table__.columns}
        col_values["wilaya_codes"] = csv_to_codes(col_values.get("wilaya_codes"))
        item = MedicationRequestPublicItem.model_construct(
            **col_values,
            patient=patient_payload,
        )
        items.append(item)
    return items


def _batch_response_counts_for(
    db: Session, request_ids: list[uuid.UUID]
) -> dict[uuid.UUID, int]:
    """One ``SELECT request_id, COUNT(*)`` over the page's IDs.

    Returns a dict keyed by ``request_id``; IDs without responses are
    absent from the dict (callers should treat missing as 0). Single
    round-trip; no N+1. The ``pharmacy_responses.request_id`` column is
    indexed (migration f2b3c4d5e6f7) so the GROUP BY is bounded by the
    page (≤100 IDs).
    """
    if not request_ids:
        return {}
    from app.models.pharmacy_response import PharmacyResponse
    from sqlalchemy import func

    rows = (
        db.query(PharmacyResponse.request_id, func.count(PharmacyResponse.id))
        .filter(PharmacyResponse.request_id.in_(request_ids))
        .group_by(PharmacyResponse.request_id)
        .all()
    )
    return {rid: count for rid, count in rows}


def _build_patient_list_items(
    rows: list[MedicationRequest],
    batch_counts,
) -> list[MedicationRequestRead]:
    """Patient-facing ORM → DTO with `response_count` injected.

    Mirrors the privacy-safe `_to_public_items` pattern: a single
    aggregate query resolves the response counts for the whole page
    (no N+1), and ``model_construct`` skips Pydantic validation so the
    injected ``response_count`` is accepted without a column on the
    ORM.
    """
    if not rows:
        return []
    request_ids = [r.id for r in rows]
    counts = batch_counts(request_ids)
    items: list[MedicationRequestRead] = []
    for r in rows:
        col_values = {c.name: getattr(r, c.name) for c in r.__table__.columns}
        col_values["wilaya_codes"] = csv_to_codes(col_values.get("wilaya_codes"))
        col_values["response_count"] = int(counts.get(r.id, 0))
        items.append(MedicationRequestRead.model_construct(**col_values))
    return items



from app.services.audit_log_service import (
    ENTITY_MEDICATION_REQUEST,
    AuditLogService,
)
from app.services.medication_validation import (
    MedicationValidationError,
    get_provider as get_medication_provider,
)
from app.services.compliance_detection import (
    ComplianceDetectionError,
    evaluate_compliance,
    get_compliance_provider,
)
from app.services.notification_service import (
    TYPE_ACCEPTANCE_CANCELLED,
    TYPE_ACCEPTANCE_PENDING,
    TYPE_FULFILLMENT_CONFIRMED,
    TYPE_FULFILLMENT_REVERSED,
    TYPE_NEW_REQUEST,
    TYPE_REQUEST_EXPIRED,
    TYPE_REQUEST_FULFILLED,
    NotificationService,
)
from app.types import REQUEST_TYPE_DEFAULT, RequestType, REQUEST_TYPES

# Notification copy for the fulfilment-reversed flow. Sent to the party
# that did NOT click undo so they're alerted the request is open again.
FULFILLMENT_REVERSED_TITLE = "Request reopened"
FULFILLMENT_REVERSED_PATIENT_MESSAGE = (
    "The pharmacy reversed the fulfilment. Your request is open again."
)
FULFILLMENT_REVERSED_PHARMACIST_MESSAGE = (
    "The patient reversed the fulfilment. The request is open again."
)

# Notification copy for unattended operations (scheduler/CLI).
FULFILLED_TITLE = "Request Fulfilled"
FULFILLED_MESSAGE = "Your medication request has been fulfilled."
EXPIRED_TITLE = "Request Expired"
EXPIRED_MESSAGE = "Your medication request has expired."

# New-request fan-out copy (sent to every approved pharmacist).
NEW_REQUEST_TITLE = "New Medication Request"
NEW_REQUEST_MESSAGE = "A patient just posted a new prescription request. Check the feed to respond."

# Phase 17 — two-step fulfilment copy. Kept here so it's easy to tweak in one
# place and so the strings are obvious in audit / notification snapshots.
ACCEPTANCE_PENDING_TITLE = "Response accepted"
ACCEPTANCE_PENDING_PATIENT_MESSAGE = (
    "You accepted a pharmacy. They'll confirm fulfilment shortly."
)
ACCEPTANCE_PENDING_PHARMACIST_MESSAGE = (
    "The patient accepted your response. Confirm fulfilment once the "
    "prescription is ready."
)
FULFILLMENT_CONFIRMED_TITLE = "Request fulfilled"
FULFILLMENT_CONFIRMED_PATIENT_MESSAGE = (
    "The pharmacy confirmed your prescription is fulfilled."
)
FULFILLMENT_CONFIRMED_PHARMACIST_MESSAGE = (
    "You marked the request as fulfilled."
)
ACCEPTANCE_CANCELLED_TITLE = "Acceptance cancelled"
ACCEPTANCE_CANCELLED_PHARMACIST_MESSAGE = (
    "The patient cancelled their acceptance. The request is open again."
)

# Business rules
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"}
ALLOWED_IMAGE_EXTS = {"jpg", "jpeg", "png", "webp", "jfif", "heic", "heif"}
# Bounded semaphore that caps concurrent AI validation calls so a burst of
# medication uploads does not exhaust the thread pool. Each call blocks a
# worker for AI_TIMEOUT_SECONDS (default 30s). The limit is read from settings
# at import time (settings are final after app start).
_AI_SEMAPHORE = threading.Semaphore(
    settings.AI_CONCURRENCY_LIMIT if settings.AI_CONCURRENCY_LIMIT > 0 else 1000
)
REQUEST_TTL_HOURS = 24

logger = logging.getLogger(__name__)
UPLOAD_SUBDIR = "medication_requests"
MAX_PAGE_SIZE = 100


def _resolve_within_upload_dir(relative_path: str) -> Path:
    """Resolve ``relative_path`` under ``UPLOAD_DIR`` and reject path traversal.

    Defends against persisted ``image_path`` values that — while server-generated
    at write time — are treated as untrusted here. Resolves symlinks/``..``/
    ``.`` sequences with :func:`Path.resolve` and verifies the resolved path
    stays INSIDE ``UPLOAD_DIR``. Any escape (``../``, ``..\\``, absolute paths,
    symlink escapes) yields a 404 so no on-disk layout information leaks.
    """
    base = Path(settings.UPLOAD_DIR).resolve()
    candidate = (base / relative_path).resolve()
    try:
        candidate.relative_to(base)
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Image file not found.",
        )
    return candidate


class MedicationRequestService:
    """Orchestrates medication request creation and retrieval."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.repo = MedicationRequestRepository(db)
        self.audit = AuditLogService(db)

    # --- creation ---

    def create_request(
        self,
        patient: User,
        image: UploadFile,
        description: str | None = None,
        with_chifa: bool = False,
        prescription_mode: str | None = None,
        wilaya_codes: list[str] | tuple[str, ...] | None = None,
        manual_review: bool = False,
        request_type: RequestType = REQUEST_TYPE_DEFAULT,
    ) -> MedicationRequest:
        # --- validate the request_type discriminator -----------------------
        # The router already enforces {"prescription", "medication"} but the
        # service is the last line of defence: an invalid value here would
        # either 500 (bad INSERT) or silently land in the wrong column
        # default. Mirrors the ``prescription_mode`` pattern.
        if request_type not in REQUEST_TYPES:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "request_type must be 'prescription' or 'medication'."
                ),
            )
        # --- validate + normalise the wilaya target set --------------------
        # The patient must pick at least one wilaya; the request is invisible
        # to pharmacists who don't share a wilaya with the request. Codes
        # are validated against the canonical Algeria list and stored as a
        # comma-separated string for SQLite portability.
        if not wilaya_codes:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="At least one wilaya is required.",
            )
        try:
            request_wilaya_codes = normalise_wilaya_codes(list(wilaya_codes))
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(exc),
            ) from exc
        wilaya_csv = codes_to_csv(request_wilaya_codes)

        # Objective 4 — upload abuse protection. Fail BEFORE touching the file
        # so a rate-limited/capped patient cannot burn disk or inflate counts.
        #
        # P1-4 fix: the previous implementation performed two SELECTs (active
        # count + recent count) with no lock, then proceeded to the INSERT.
        # Two concurrent create_request calls from the same patient could
        # both pass the SELECTs (count=0), then both proceed — the
        # ``MAX_ACTIVE_REQUESTS_PER_PATIENT=5`` cap is exceeded under
        # contention. The upload rate window can similarly be exceeded.
        # We now wrap the check+create in a Postgres advisory lock keyed
        # on the patient id. SQLite (used in tests) raises on the
        # pg_try_advisory_xact_lock call; the dblock helper swallows that
        # and yields False, so we detect the SQLite path via the DATABASE_URL
        # and skip the lock (tests are single-process so the race does not
        # exist there).
        from app.core.config import settings as _settings
        is_postgres = not _settings.DATABASE_URL.startswith("sqlite")
        if is_postgres:
            from app.core.dblock import pg_try_advisory_lock

            with pg_try_advisory_lock(
                self.db, f"create_request:{patient.id}"
            ) as acquired:
                if not acquired:
                    # Another concurrent request from the same patient is
                    # already in the check+insert critical section. Refuse
                    # rather than racing — the patient can retry in a moment.
                    raise HTTPException(
                        status_code=status.HTTP_409_CONFLICT,
                        detail=(
                            "Another request from this account is currently "
                            "being processed. Please try again in a moment."
                        ),
                    )
                self._enforce_upload_limits(patient)
        else:
            self._enforce_upload_limits(patient)

        image_path = self._save_image(image)

        # Medication-only AI validation. Runs AFTER the image is saved (the
        # provider reads from storage) and BEFORE the DB insert (so a
        # rejection cleans up the file and never creates a row). A ``None``
        # provider means AI validation is disabled in this environment
        # (dev / CI / tests); the request proceeds unchanged — this is the
        # documented "off" mode and never silently bypasses a configured
        # provider. Errors from the configured provider are converted to
        # 503 so the patient sees a retry-friendly message.
        if request_type == "medication":
            self._run_medication_ai_validation(image_path)

        # Compliance check: ONLY for prescription type when OCR succeeded
        # (manual_review=False). When manual_review=True, the existing manual
        # review flow handles moderation — compliance is NOT run on OCR-failed
        # uploads (per the spec: "If OCR fails → Existing Admin Manual Review
        # (unchanged)"). The medication type skips compliance entirely.
        # The check runs on the REDACTED image (which is already saved at
        # image_path). The AI only reports indicators; the backend evaluates
        # them against the configured threshold. If the AI call fails, the
        # request is routed to compliance review (fail-closed) — never sent
        # to pharmacists. If the provider is not configured (empty env var),
        # the check is skipped entirely (feature off).
        compliance_report = None
        compliance_requires_review = False
        compliance_provider_name: str | None = None
        if request_type == "prescription" and not manual_review:
            (
                compliance_report,
                compliance_requires_review,
                compliance_provider_name,
            ) = self._run_compliance_check(image_path)

        now = datetime.now(timezone.utc)
        if manual_review:
            status = "pending_manual_review"
            expires_at = now + timedelta(hours=settings.MANUAL_REVIEW_TTL_HOURS)
        elif compliance_requires_review:
            status = "compliance_review_pending"
            expires_at = now + timedelta(hours=settings.COMPLIANCE_REVIEW_TTL_HOURS)
        else:
            status = "active"
            expires_at = now + timedelta(hours=REQUEST_TTL_HOURS)
        request = MedicationRequest(
            patient_id=patient.id,
            image_path=image_path,
            description=description,
            status=status,
            expires_at=expires_at,
            extension_count=0,
            request_type=request_type,
        )
        request.created_at = utcnow()
        request.with_chifa = with_chifa
        # Medication requests have no prescription-mode concept —
        # the photo IS the medication. Always store NULL even if the
        # client sends a value (defense-in-depth).
        if request_type == "medication":
            request.prescription_mode = None
        else:
            request.prescription_mode = prescription_mode
        request.wilaya_codes = wilaya_csv
        if manual_review:
            request.manual_review_expires_at = expires_at
        if compliance_requires_review:
            request.compliance_status = "flagged"
            request.compliance_report = compliance_report
            request.compliance_provider = compliance_provider_name
            request.compliance_checked_at = utcnow()
            request.compliance_review_expires_at = expires_at
        created = self.repo.create(request)
        # Audit (best-effort; never breaks request creation).
        self.audit.log_action(
            action="request_created",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=patient.id,
            entity_id=created.id,
            details="Patient created a medication request.",
        )
        # New-request fan-out: only notify approved pharmacists whose
        # wilaya_codes INTERSECT the new request's wilaya_codes. This
        # matches the visibility rules of the /requests/active feed and is
        # a big perf win (far fewer notifications per request).
        #
        # P1-3 fix: the fan-out is dispatched to a daemon thread (see
        # ``tasks.background.run_in_background``) so the request handler
        # returns to the patient immediately. Previously the for-loop
        # ran inline; each iteration's ``bus.publish`` blocks the request
        # thread on ``asyncio.run_coroutine_threadsafe(...).result(timeout=1.0)``
        # per SSE subscriber, so 1,000 matching pharmacists x 5 SSE
        # connections could block for 5,000s. With the daemon, the patient
        # gets their 201 in milliseconds regardless of the fan-out size.
        # The daemon opens its own DB session (the request-thread session
        # is closed by the time the daemon runs) and commits its own work.
        #
        # ``manual_review=True`` requests stay in ``pending_manual_review``
        # and are invisible to pharmacists until the admin approves them.
        # ``compliance_review_pending`` requests are likewise invisible until
        # the admin approves them in the compliance queue. The notification
        # for those is fired from ``ManualReviewService.approve`` /
        # ``ComplianceReviewService.approve`` respectively. Sending it here
        # as well would double-notify AND leak the request's existence
        # before moderation.
        if not manual_review and not compliance_requires_review:
            from app.tasks.background import run_in_background, is_run_synchronously

            sync = is_run_synchronously()

            # P1-3 fix: the fan-out runs on a daemon thread (see
            # ``tasks.background.run_in_background``) so the request
            # handler returns to the patient immediately. The daemon
            # opens its own DB session because the request-thread session
            # is closed by the time the daemon runs.
            #
            # In the test environment the per-test in-memory SQLite engine
            # is bound to a StaticPool, and a fresh ``SessionLocal()`` on
            # any thread points at the ORIGINAL engine from app startup
            # (which has the schema, but the test's data is in a NEW
            # engine the test created). The test fixture toggles
            # ``_run_synchronously`` to run inline on the request thread
            # using the request's session — which IS the test's session.
            if sync:
                fanout_db = self.db
                try:
                    self._do_fanout(fanout_db, request_wilaya_codes)
                    fanout_db.commit()
                except Exception:
                    logger.exception(
                        "notification fanout failed for request %s",
                        created.id,
                    )
                    try:
                        fanout_db.rollback()
                    except Exception:
                        pass
            else:
                def _fanout():
                    from app.core.algeria import csv_to_codes, has_intersection
                    from app.repositories.pharmacist_profile_repository import (
                        PharmacistProfileRepository,
                    )
                    from app.services.notification_service import (
                        TYPE_NEW_REQUEST,
                        NotificationService,
                    )

                    fanout_db = SessionLocal()
                    try:
                        self._do_fanout(fanout_db, request_wilaya_codes)
                        fanout_db.commit()
                    except Exception:
                        logger.exception(
                            "notification fanout failed for request %s",
                            created.id,
                        )
                        try:
                            fanout_db.rollback()
                        except Exception:
                            pass
                    finally:
                        fanout_db.close()

                run_in_background(_fanout)

        # Single commit of the request + audit + notifications (repos are
        # transaction-neutral; they flush only). The audit is savepoint-protected,
        # so its failure is swallowed and cannot block this commit.
        #
        # F7: if the commit fails, the file we already wrote would otherwise
        # orphan on disk (the DB row never lands, but the bytes are real).
        # Clean up best-effort on commit failure; an OSError here is logged
        # but never raised — the caller already gets the commit error.
        try:
            self.db.commit()
        except Exception:
            self._safe_unlink_relative(image_path)
            raise
        # Phase F9.1 Part 3: business metric — increment the counter
        # for the just-created request. Best-effort: a metrics failure
        # never poisons the create path.
        try:
            from app.core.metrics import medication_requests_created_total

            medication_requests_created_total.labels(status="active").inc()
        except Exception:  # noqa: BLE001
            pass
        # F10 — publish the request-created event to the admin
        # operations feed. Best-effort: a bus failure never poisons
        # the create path. The audit row is already durable (committed
        # above), so the live stream is a UX hint, not the source of
        # truth — the admin's next page load will re-derive the event
        # from the audit log.
        try:
            from app.core.admin_events import AdminEventEnvelope, admin_bus

            admin_bus.publish(
                AdminEventEnvelope(
                    type="admin_event",
                    payload={
                        "id": f"req-created:{created.id}",
                        "kind": (
                            "request_prescription_created"
                            if request_type == "prescription"
                            else "request_medication_created"
                        ),
                        "title": (
                            "New prescription request"
                            if request_type == "prescription"
                            else "New medication request"
                        ),
                        "description": (
                            f"Patient submitted a {request_type} request."
                        ),
                        "request_id": str(created.id),
                        "request_type": request_type,
                        "pharmacy_name": None,
                        "assigned_pharmacist": None,
                        "actor_name": None,
                        "occurred_at": created.created_at.isoformat(),
                    },
                )
            )
        except Exception:  # noqa: BLE001
            pass
        # And the AI compliance completion event (if applicable).
        if (
            request_type == "prescription"
            and not manual_review
            and created.compliance_checked_at is not None
        ):
            try:
                from app.core.admin_events import AdminEventEnvelope, admin_bus

                admin_bus.publish(
                    AdminEventEnvelope(
                        type="admin_event",
                        payload={
                            "id": f"ai-compliance:{created.id}",
                            "kind": "ai_compliance_completed",
                            "title": "AI compliance analysis completed",
                            "description": (
                                f"AI ({created.compliance_provider or 'unknown'}) "
                                f"completed compliance analysis."
                            ),
                            "request_id": str(created.id),
                            "request_type": "prescription",
                            "pharmacy_name": None,
                            "assigned_pharmacist": None,
                            "actor_name": None,
                            "occurred_at": created.compliance_checked_at.isoformat(),
                        },
                    )
                )
            except Exception:  # noqa: BLE001
                pass
        return created

    @staticmethod
    def _do_fanout(fanout_db, request_wilaya_codes):
        """Inner fan-out loop (extracted so test + production paths share it).

        P1-3 fix: production path runs this on a daemon thread with a
        fresh ``SessionLocal()``; the test path runs it inline on the
        request thread using the test's session (the StaticPool test
        engine is per-test; a new ``SessionLocal`` on a different
        thread would point at a different in-memory database).
        """
        from app.core.algeria import csv_to_codes, has_intersection
        from app.repositories.pharmacist_profile_repository import (
            PharmacistProfileRepository,
        )
        from app.services.notification_service import (
            TYPE_NEW_REQUEST,
            NotificationService,
        )

        notifier = NotificationService(fanout_db)
        for pharm, profile in PharmacistProfileRepository(
            fanout_db
        ).list_approved_with_profiles():
            pharm_codes = csv_to_codes(profile.wilaya_codes)
            if not has_intersection(request_wilaya_codes, pharm_codes):
                continue
            notifier.notify_user(
                user_id=pharm.id,
                type_=TYPE_NEW_REQUEST,
                title=NEW_REQUEST_TITLE,
                message=NEW_REQUEST_MESSAGE,
            )

    @staticmethod
    def _safe_unlink_relative(rel_path: str) -> None:
        """Best-effort delete for a file we just wrote.

        Used to avoid leaving orphan bytes on disk when the DB commit fails
        AFTER the file was persisted. Delegates to the Storage
        abstraction so the same code works for ``LocalStorage`` and
        ``S3Storage``. Missing keys are a no-op (``Storage.delete`` is
        idempotent).
        """
        try:
            from app.core.storage import get_storage

            get_storage().delete(rel_path)
        except Exception:  # noqa: BLE001
            # Never raise from cleanup — the caller is already handling the
            # real failure. Logged via the global unhandled-exception handler
            # if it ever matters.
            pass

    # --- Objective 4: upload abuse protection ---

    def _enforce_upload_limits(self, patient: User) -> None:
        """Reject if the patient exceeds the active-request cap, the upload-rate
        window, or free disk drops below the safety floor.

        All three are checked up-front so none of them silently allows a flood.
        Each failure is a clear, distinct HTTP error.
        """
        now = datetime.now(timezone.utc)

        # 1. Per-patient active-request cap.
        active = self.repo.count_active_unexpired(str(patient.id), now)
        if active >= settings.MAX_ACTIVE_REQUESTS_PER_PATIENT:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "You have too many active medication requests. "
                    "Fulfill, cancel, or let one expire before creating another."
                ),
            )

        # 2. Per-patient upload-rate window.
        since = now - timedelta(seconds=settings.UPLOAD_RATE_WINDOW_SECONDS)
        recent = self.repo.count_recent_creates_by_patient(
            str(patient.id), since
        )
        if recent >= settings.UPLOAD_RATE_LIMIT:
            # --- Phase F8.5 Part 9: record the rejection -----------
            try:
                from app.core.metrics import rate_limit_rejections_total

                rate_limit_rejections_total.labels(
                    limiter="request_creation", scope="per_user"
                ).inc()
            except Exception:  # noqa: BLE001
                pass
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail=(
                    "You have created too many medication requests recently. "
                    "Please try again later."
                ),
            )

        # 3. Disk-space safety net on the upload volume.
        from app.core.uploadutil import check_free_disk

        check_free_disk()

    def _save_image(self, image: UploadFile) -> str:
        # Validate content type
        ctype = (image.content_type or "").lower()
        if ctype not in ALLOWED_IMAGE_TYPES:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail=f"Unsupported image type '{ctype}'. Allowed: jpg, jpeg, png, webp, heic, heif.",
            )

        # Validate extension as a secondary defense
        ext = Path(image.filename or "").suffix.lower().lstrip(".")
        if ext not in ALLOWED_IMAGE_EXTS:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Image must be jpg, jpeg, png, webp, jfif, heic, or heif.",
            )

        # Read and size-check (single read into memory; 10 MB cap is safe)
        data = image.file.read()
        if len(data) > settings.MAX_UPLOAD_SIZE:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Image exceeds the size limit.",
            )

        # Phase 16 (M4): sniff the ACTUAL bytes — reject renamed executables,
        # polyglots, and any file whose content doesn't match its declared type.
        from app.core.filevalidation import content_matches_declared

        if not content_matches_declared(ctype, data):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Image content does not match its declared type.",
            )

        # Phase F8.5 Part 4: strip EXIF + auxiliary metadata before persisting.
        # ``strip_exif`` returns the original bytes on parse failure (so
        # images that passed magic-byte content validation are never blocked
        # by the sanitiser) and the scrubbed bytes on success.
        from app.core.image_sanitizer import strip_exif

        data = strip_exif(data, ctype)

        # P2-3 fix: explicitly probe for a Pillow DecompressionBombError.
        # The image sanitizer catches all exceptions and passes the bytes
        # through unchanged on failure — a maliciously crafted 10 MB PNG
        # that decodes to 40+ MP gets stored as-is, then explodes the
        # process memory when the patient / pharmacist / admin opens the
        # image. The MAX_UPLOAD_SIZE=10MB cap bounds the worst case to
        # ~640MB transient alloc, but per-image. We reject the upload
        # with a 422 instead of letting it through.
        from PIL import Image as _PILImage

        try:
            with _PILImage.open(io.BytesIO(data)) as _probe:
                # Force the decoder to at least read the header.
                _ = _probe.size
        except _PILImage.DecompressionBombError:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "Image is too large when decompressed. "
                    "Please re-save the image at a smaller size and try again."
                ),
            )
        except Exception:
            # Other parse errors are surfaced by the magic-byte / strip_exif
            # pass above. Don't add a second 415 for the same problem.
            pass

        # Persist via the Storage abstraction (Phase F8.6 Part 1). A generated
        # UUID filename is used so the original upload filename (which may
        # contain PII or traversal sequences) is never written to disk or
        # stored in the DB. The Storage implementation decides whether to
        # write to the local filesystem (STORAGE_BACKEND=local) or upload
        # to S3 (STORAGE_BACKEND=s3) — the caller is backend-agnostic.
        import tempfile as _tempfile
        from app.core.storage import get_storage

        filename = f"{uuid.uuid4().hex}.{ext}"
        with _tempfile.NamedTemporaryFile(
            prefix="pharmy-upload-", suffix=f".{ext}", delete=False
        ) as tf:
            tf.write(data)
            tmp_source = tf.name
        try:
            key = get_storage().save(UPLOAD_SUBDIR, filename, tmp_source)
        except Exception:
            # Phase F9.1 Part 3: business metric — the storage layer
            # failed to persist the image.
            try:
                from app.core.metrics import uploads_total

                uploads_total.labels(
                    type="prescription", status="failed"
                ).inc()
            except Exception:  # noqa: BLE001
                pass
            raise
        finally:
            # The Storage backend has now copied the bytes to its own
            # destination; the tempfile is no longer needed.
            try:
                Path(tmp_source).unlink()
            except FileNotFoundError:
                pass

        # Phase F9.1 Part 3: business metric — the upload was
        # persisted. Counter is bumped on the success path.
        try:
            from app.core.metrics import uploads_total

            uploads_total.labels(
                type="prescription", status="success"
            ).inc()
        except Exception:  # noqa: BLE001
            pass

        return key

    def _run_medication_ai_validation(self, image_path: str) -> None:
        """Run the configured AI provider on a medication-photo upload.

        Behaviour matrix:
          * Provider NOT configured (AI_PROVIDER=""): skip silently. This
            matches the existing "off" mode for cache + maintenance and
            lets dev/CI run without an API key.
          * Provider returns ``True``: pass. The request is created.
          * Provider returns ``False``: 422 with a friendly message. The
            file is best-effort deleted so we don't leak a rejected
            photo on disk.
          * Provider raises :class:`MedicationValidationError` (timeout,
            transport error, non-2xx, malformed body, missing key, ...):
            503 so the patient sees a retry-friendly message. The file
            is also cleaned up — a half-failed validation never leaves
            a row in the DB but a stuck file would be worse.

        The provider is resolved at call time (NOT cached) so changing
        ``AI_PROVIDER`` only requires a restart. The same provider
        object can be re-used across requests — its only state is the
        API key + model name, which never changes at runtime.
        """
        provider = get_medication_provider()
        if provider is None:
            # AI validation disabled. Documented in AGENTS.md: this is
            # the dev/CI default. Production must set AI_PROVIDER to
            # require a check; we don't gate on ENVIRONMENT here so
            # the behaviour is uniform.
            return
        # Acquire the concurrency semaphore so a burst of medication uploads
        # does not exhaust the thread pool. The semaphore has a large default
        # when AI_CONCURRENCY_LIMIT=0 (disabled).
        acquired = _AI_SEMAPHORE.acquire(timeout=settings.AI_TIMEOUT_SECONDS)
        if not acquired:
            logger.warning(
                "AI validation concurrency limit reached; all %d slots "
                "are busy after waiting %d seconds. Rejecting upload.",
                settings.AI_CONCURRENCY_LIMIT or "unlimited",
                settings.AI_TIMEOUT_SECONDS,
            )
            self._safe_unlink_relative(image_path)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Medication AI verification is busy. Please try again shortly.",
            )
        try:
            valid = provider.validate(image_path)
        except MedicationValidationError as exc:
            # Provider failed. Clean up the saved file and surface a 503.
            self._safe_unlink_relative(image_path)
            logger.warning("Medication AI validation failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "We couldn't verify your medication photo right now. "
                    "Please try again in a moment."
                ),
            ) from exc
        finally:
            _AI_SEMAPHORE.release()
        if not valid:
            self._safe_unlink_relative(image_path)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "The image you uploaded doesn't look like a medication "
                    "product. Please upload a clear photo of a medication "
                    "box, bottle, package, or blister pack."
                ),
            )
        # --- Prohibited DCI check (Medication mode ONLY) ----------------
        # Flow: AI detects box name -> resolves DCI -> normalize -> compare
        # against prohibited list. The DCI is authoritative, not the brand
        # name. This runs only after the YES/NO validation passed, so
        # non-medication images are already rejected with the friendlier
        # message above. A second AI call extracts the DCI; if the DCI
        # matches the prohibited list, the request is rejected with a
        # distinct 422 message that the frontend surfaces as
        # "not accepted".
        self._check_prohibited_dci(image_path, provider)

    def _check_prohibited_dci(self, image_path: str, provider) -> None:
        """Check the medication's DCI against the prohibited list.

        Uses the same provider that passed the YES/NO validation to ask
        for the DCI. If the DCI is prohibited, the file is cleaned up
        and a 422 is raised with the business-rule message. If the AI
        cannot determine the DCI (UNKNOWN/empty) the request is allowed
        through — fail-open for unknown, consistent with the off-mode.

        Provider errors (timeout, transport) are surfaced as 503, same
        as the validation step, and the file is cleaned up.
        """
        # Acquire semaphore for the second AI call as well, to keep the
        # concurrency cap accurate across both validation and DCI steps.
        acquired = _AI_SEMAPHORE.acquire(timeout=settings.AI_TIMEOUT_SECONDS)
        if not acquired:
            logger.warning(
                "AI validation concurrency limit reached during DCI check; "
                "all %d slots are busy.",
                settings.AI_CONCURRENCY_LIMIT or "unlimited",
            )
            self._safe_unlink_relative(image_path)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "We couldn't verify your medication photo right now. "
                    "Please try again in a moment."
                ),
            )
        try:
            dci_raw = provider.detect_dci(image_path)
        except MedicationValidationError as exc:
            self._safe_unlink_relative(image_path)
            logger.warning("Medication DCI detection failed: %s", exc)
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=(
                    "We couldn't verify your medication photo right now. "
                    "Please try again in a moment."
                ),
            ) from exc
        finally:
            _AI_SEMAPHORE.release()
        # Normalize and check against the prohibited set. The
        # prohibited_dcis module is the single source of truth.
        from app.core.prohibited_dcis import is_prohibited_dci, normalize_dci

        logger.info(
            "Medication DCI detected: raw=%r normalized=%r prohibited=%s",
            dci_raw,
            normalize_dci(dci_raw) if dci_raw else "",
            is_prohibited_dci(dci_raw),
        )

        if is_prohibited_dci(dci_raw):
            self._safe_unlink_relative(image_path)
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="This medication is not accepted by Pharmy, so the request cannot be submitted.",
            )

    def _run_compliance_check(
        self, image_path: str
    ) -> tuple[dict | None, bool, str | None]:
        """Run the configured compliance AI provider on a REDACTED prescription.

        Returns ``(report, requires_review, provider_name)``:
        - ``report``: the AI indicator dict (or an error dict on fail-closed).
        - ``requires_review``: True if the request should go to the compliance
          review queue.
        - ``provider_name``: the provider used (for audit/storage).

        Behaviour matrix:
          * Provider NOT configured (COMPLIANCE_AI_PROVIDER=""): skip entirely.
            Returns ``(None, False, None)``. This is the dev/CI default —
            the prescription proceeds to the normal active flow unchanged.
          * Provider configured + AI succeeds: evaluate the report against
            the configured threshold. Returns ``(report, result, name)``.
          * Provider configured + AI FAILS (timeout, transport error,
            non-2xx, malformed body): **FAIL-CLOSED**. Returns
            ``(error_report, True, name)``. The request is routed to the
            compliance review queue so a human admin decides — never sent
            to pharmacists. The error dict carries a ``"_error"`` key for
            the admin's information (never exposed to the patient).

        Fail-closed is the OPPOSITE of medication validation (which fails
        open with a 503 retry). Compliance review is a safety gate — an
        uncertain prescription must NEVER reach pharmacists automatically.
        """
        provider = get_compliance_provider()
        if provider is None:
            return None, False, None
        provider_name = (settings.COMPLIANCE_AI_PROVIDER or "").strip().lower()
        acquired = _AI_SEMAPHORE.acquire(
            timeout=settings.COMPLIANCE_AI_TIMEOUT_SECONDS
        )
        if not acquired:
            logger.warning(
                "Compliance AI concurrency limit reached; failing closed "
                "(routing to compliance review)."
            )
            return (
                {"_error": "AI concurrency limit reached"},
                True,
                provider_name,
            )
        try:
            report = provider.detect(image_path)
        except ComplianceDetectionError as exc:
            logger.warning("Compliance AI detection failed: %s", exc)
            return (
                {"_error": str(exc)},
                True,
                provider_name,
            )
        finally:
            _AI_SEMAPHORE.release()
        requires_review = evaluate_compliance(report)
        return report, requires_review, provider_name

    # --- retrieval ---

    def list_for_patient(
        self, patient: User, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequestRead]:
        """Patient's medication requests with `response_count` per item.

        Returns :class:`MedicationRequestRead` DTOs (not raw ORM rows) so
        the wire payload includes the live `response_count`. The count
        is computed in a SINGLE aggregate query over the page's
        request_ids — no N+1. The page is bounded by ``limit`` (≤100)
        so the GROUP BY is cheap.
        """
        rows = self.repo.list_by_patient(patient.id, skip=skip, limit=limit)
        return _build_patient_list_items(rows, self._batch_response_counts)

    def get_for_patient(
        self, request_id: str, patient: User
    ) -> MedicationRequestRead:
        """Single request owned by the patient, with `response_count`.

        Same owner check as the legacy path (404 if missing, 403 if not
        owner) so callers get the right HTTP semantics.
        """
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )
        if str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this medication request.",
            )
        return _build_patient_list_items(
            [request], self._batch_response_counts
        )[0]

    def list_active(
        self, viewer: User | None = None, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequest] | list[MedicationRequestPublicItem]:
        """Active, non-expired requests.

        When ``viewer`` is None (e.g. internal call from the scheduler) returns
        raw ORM rows. When a pharmacist viewer is passed it returns the
        privacy-safe ``MedicationRequestPublicItem`` list with the appropriate
        patient variant (with-phone iff the viewer holds the phone perk).
        Bias toward the patient-facing service callers by leaving the default
        off the patient path.

        The pharmacist's ``wilaya_codes`` (from their profile) scope the
        returned rows to requests that share at least one code. A legacy
        pharmacist with no wilaya_codes set (NULL in the DB) sees nothing
        here (fail-closed) — they must re-save their profile to opt in.
        """
        pharmacist_codes = self._viewer_wilaya_codes(viewer)
        rows = self.repo.list_active(
            datetime.now(timezone.utc),
            skip=skip,
            limit=limit,
            pharmacist_wilaya_codes=pharmacist_codes,
        )
        if viewer is None or viewer.role != "pharmacist":
            return rows
        return _to_public_items(self.db, viewer, rows)

    # --- history ---

    def get_patient_history(
        self, patient: User, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequestRead]:
        """Requests owned by the patient that are no longer active (fulfilled/
        expired/cancelled), newest first, with `response_count` per item."""
        rows = self.repo.list_history_for_patient(
            str(patient.id), skip=skip, limit=limit
        )
        return _build_patient_list_items(rows, self._batch_response_counts)

    def get_pharmacist_history(
        self, pharmacist: User, skip: int = 0, limit: int = 100
    ) -> list[MedicationRequest]:
        """Distinct requests the pharmacist has responded to, regardless of status."""
        return self.repo.list_history_for_pharmacist(
            str(pharmacist.id), skip=skip, limit=limit
        )

    # --- pharmacist feed (paginated) ---

    def list_active_requests(
        self, page: int = 1, page_size: int = 20
    ) -> PaginatedMedicationRequests:
        """Active, non-expired requests as a paginated, public-facing feed.

        No patient information or raw image_path is exposed — only an image_url
        that resolves through the authenticated image endpoint.
        """
        # Validate pagination
        page = max(page, 1)
        page_size = max(page_size, 1)
        page_size = min(page_size, MAX_PAGE_SIZE)
        skip = (page - 1) * page_size

        rows = self.repo.get_active_requests(skip=skip, limit=page_size)
        total = self.repo.count_active_requests()

        items = [
            MedicationRequestFeedItem(
                id=r.id,
                description=r.description,
                image_url=f"/requests/{r.id}/image",
                created_at=r.created_at,
                expires_at=r.expires_at,
                with_chifa=r.with_chifa,
                prescription_mode=r.prescription_mode,
                wilaya_codes=csv_to_codes(r.wilaya_codes),
            )
            for r in rows
        ]
        return PaginatedMedicationRequests(
            items=items,
            total=total,
            page=page,
            page_size=page_size,
        )

    # --- wilaya scope helper ---

    def _viewer_wilaya_codes(self, viewer: User | None) -> list[str] | None:
        """Return the pharmacist viewer's wilaya_codes list, or ``None`` if
        the caller isn't a pharmacist or hasn't opted in yet.

        Used by :meth:`list_active` and :meth:`search_requests` to scope
        the result set to requests that share a wilaya with the viewer.
        Returning ``None`` instead of ``[]`` is intentional — the
        repository treats ``None`` as "no filter" (used by the scheduler
        and the patient-facing paths). The pharmacist path always
        resolves to either the actual codes (filter applied) or ``[]``
        (no overlap possible — fail-closed).
        """
        if viewer is None or viewer.role != "pharmacist":
            return None
        profile = PharmacistProfileRepository(self.db).get_by_user_id(
            str(viewer.id)
        )
        if profile is None or not profile.wilaya_codes:
            return []
        return csv_to_codes(profile.wilaya_codes)

    def _batch_response_counts(
        self, request_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, int]:
        """Service-instance wrapper around :func:`_batch_response_counts_for`.

        Bound to the service so :meth:`list_for_patient`,
        :meth:`get_patient_history`, and :meth:`get_for_patient` can pass
        a callable into :func:`_build_patient_list_items` without
        reaching for the module-level helper directly.
        """
        return _batch_response_counts_for(self.db, request_ids)

    # --- image serving ---

    def get_request_image_key(self, request_id: str, user: User) -> str:
        """Return the storage key for a request's image, enforcing authorization.

        The returned key is opaque to the caller — it is the value the
        ``MedicationRequest.image_path`` column stores. The route then
        resolves it via :func:`app.core.storage.get_storage` to either a
        local filesystem path (``LocalStorage.absolute_path``) or streams
        it to a tempfile for ``FileResponse`` (the S3 case).

        Allowed callers:
          * the request's owner (patient), OR
          * an approved pharmacist who is permitted to SEE this request — i.e.
            either they have a ``pharmacy_responses`` row on it (they engaged
            with it, so it appears in their history), or the request is in a
            feed-visible state (``active`` / ``pending_fulfillment``) AND the
            pharmacist's wilaya targeting set overlaps the request's wilayas.

        This matches the scope enforced by ``/requests/active`` and
        ``/requests/search``: an approved pharmacist must never be able to
        fetch the prescription image of a request that would never appear in
        their feed (another wilaya, or a historical request they didn't
        respond to). Existence is hidden behind a 404 to avoid leaking
        request state to an out-of-scope caller.
        """
        # 1. Request must exist
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Authorization by role
        if user.role == "patient":
            # Owner check
            if str(request.patient_id) != str(user.id):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Medication request not found.",
                )
        elif user.role == "pharmacist":
            # Approval check
            if user.status != "approved":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="Pharmacist account not approved.",
                )
            # Scope check: the pharmacist may only view images of requests they
            # are permitted to see (feed-visible + wilaya-overlapping, OR a
            # request they have responded to). This closes the cross-tenant
            # image-read gap where any approved pharmacist could fetch any
            # request's image by guessing/enumerating the UUID.
            if not self._pharmacist_may_view_request(user, request):
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Medication request not found.",
                )
        else:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are not authorized to view this image.",
            )

        # 3. Return the key. The route decides between 200 (file present),
        #    410 (file was auto-deleted by the retention sweep — Phase F9.2),
        #    and 404 (authorization failed — already raised above). We do NOT
        #    raise 404 here for a missing file because that would mask the
        #    410 branch and break the retention contract.
        from app.core.storage import get_storage

        key = request.image_path
        if not key:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Image file not found.",
            )
        return key

    def _pharmacist_may_view_request(
        self, pharmacist: User, request: MedicationRequest
    ) -> bool:
        """True iff an approved pharmacist may view a request's image.

        Two legitimate paths:
          1. The pharmacist has a ``pharmacy_responses`` row on the request
             (they responded to it; it shows up in their history regardless of
             the request's current status or wilaya).
          2. The request is feed-visible (``active`` or ``pending_fulfillment``)
             AND the pharmacist's wilaya targeting set overlaps the request's
             wilaya codes — i.e. the request would appear in their feed/search.
        """
        # Path 1: the pharmacist engaged with this request.
        responded = (
            PharmacyResponseRepository(self.db)
            .get_by_request_and_pharmacist(request.id, pharmacist.id)
            is not None
        )
        if responded:
            return True
        # Path 2: feed-visible + wilaya overlap.
        if request.status not in ("active", "pending_fulfillment"):
            return False
        pharmacist_codes = self._viewer_wilaya_codes(pharmacist)
        if not pharmacist_codes:
            # Legacy pharmacist with no wilaya targeting set — fail-closed.
            return False
        request_codes = csv_to_codes(request.wilaya_codes)
        return has_intersection(pharmacist_codes, request_codes)

    # --- extension ---

    def extend_request(
        self,
        request_id: str,
        patient: User,
    ) -> MedicationRequest:
        # 1. Request must exist
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Patient must own the request
        if str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this medication request.",
            )

        # 3. Request must not be fulfilled
        if request.status == "fulfilled":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot extend a fulfilled request.",
            )

        # 4. Request must not be cancelled
        if request.status == "cancelled":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot extend a cancelled request.",
            )

        # 4b. Phase 17 — a request in pending_fulfilment is already on its way
        # to fulfilment; extending would silently bump the deadline the
        # pharmacist is racing against. The patient must cancel acceptance
        # first, then extend.
        if request.status == "pending_fulfillment":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cannot extend a request waiting on pharmacist "
                    "confirmation. Cancel the acceptance first."
                ),
            )

        # 5. extension_count must be < 1 (one extension allowed)
        if request.extension_count >= 1:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Request has already been extended the maximum number of times.",
            )

        # 6. Extend: revive (status=active covers expired-but-not-closed), add 24h, increment
        request.status = "active"
        request.expires_at = request.expires_at + timedelta(hours=REQUEST_TTL_HOURS)
        request.extension_count = request.extension_count + 1
        updated = self.repo.update(request)
        # Audit (best-effort; never breaks the extension).
        self.audit.log_action(
            action="request_extended",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=patient.id,
            entity_id=updated.id,
            details=(
                f"Medication request extended to {updated.extension_count} "
                f"time(s)."
            ),
        )
        # Single commit of the extension + audit (repos are transaction-neutral).
        self.db.commit()
        # Phase F9.1 Part 3: business metric — the request was extended.
        try:
            from app.core.metrics import medication_requests_created_total

            medication_requests_created_total.labels(status="extended").inc()
        except Exception:  # noqa: BLE001
            pass
        return updated

    # --- deletion ---

    def delete_request(self, request_id: str, patient: User) -> None:
        """Permanently delete a patient's own medication request.

        Guards mirror fulfill_request/extend_request:
          1. Existence (404)
          2. Ownership (403)
          3. Fulfilled requests are locked — they have an accepted pharmacy,
             i.e. a completed transaction (409). Active + expired are deletable.

        The DB's ON DELETE CASCADE (migration b4c5d6e7f8a9) removes every
        pharmacy_response on this request; the on-disk image is deleted
        best-effort; an audit row is written (savepoint-protected) so the
        deletion remains traceable after the cascade.
        """
        # 1. Request must exist.
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Patient must own the request.
        if str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this medication request.",
            )

        # 3. Fulfilled requests are not deletable (terminal transaction state).
        if request.status == "fulfilled":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A fulfilled request cannot be deleted.",
            )

        # 3b. Phase 17 — pending_fulfilment has an accepted pharmacist waiting
        # on confirmation. The patient must cancel acceptance (which moves the
        # request back to active) before they can delete it. Otherwise the
        # deletion would leave the pharmacist's "your response was chosen"
        # notification dangling.
        if request.status == "pending_fulfillment":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cancel the pending acceptance before deleting this request."
                ),
            )

        # 4. Best-effort image deletion via the Storage abstraction. Never
        #    block the record delete on a backend error (the row + audit
        #    must still be removed). ``Storage.delete`` is idempotent
        #    (a missing key is not an error) and handles its own path
        #    traversal protection.
        try:
            from app.core.storage import get_storage

            get_storage().delete(request.image_path)
        except Exception:  # noqa: BLE001
            # Any backend error — log via the audit below and proceed.
            pass

        # 5. Audit the deletion BEFORE the row is removed, savepoint-protected
        #    so an audit failure cannot block the delete. The audit row lives
        #    on after the request is cascaded out.
        # F10 — also publishes the deletion event to the admin feed.
        self.audit.log_action_and_publish(
            action="request_deleted",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=patient.id,
            entity_id=request.id,
            details="Patient deleted a medication request.",
        )

        # 6. Remove the responses then the request row (flush only) + single
        #    commit. Explicit response deletion is defence-in-depth: prod
        #    Postgres would cascade it anyway (migration b4c5d6e7f8a9), but the
        #    policy isn't in the model, so this guarantees correctness on every
        #    backend.
        PharmacyResponseRepository(self.db).delete_for_request(request.id)
        self.repo.delete(request)
        self.db.commit()

    # --- acceptance + fulfilment (Phase 17 two-step flow) ---

    def accept_response(
        self,
        request_id: str,
        response_id: str,
        patient: User,
    ) -> MedicationRequest:
        """Patient accepts a pharmacy response.

        Phase 17 — sets ``status='pending_fulfillment'`` (NOT fulfilled). The
        responding pharmacist must call :meth:`confirm_fulfillment` to flip
        the request to ``fulfilled``. The patient can roll the acceptance
        back with :meth:`cancel_acceptance`.

        Transactional: the conditional UPDATE either commits both the status
        flip and the ``accepted_response_id`` write or commits neither.
        """
        # 1. Request must exist.
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Patient must own the request.
        if str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this medication request.",
            )

        # 3. Already-fulfilled is the most specific 409 (the request is
        #    terminal; nothing more to accept).
        if request.status == "fulfilled":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Medication request has already been fulfilled.",
            )

        # 4. Already pending — the patient can only have one acceptance at a
        #    time. They must cancel before accepting another response.
        if request.status == "pending_fulfillment":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "You already accepted a response for this request. "
                    "Cancel that acceptance before accepting another."
                ),
            )

        # 5. Reject if cancelled/expired.
        if request.status not in ("active",):
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Medication request is no longer active.",
            )

        # 6. Response must exist and belong to this request.
        response_repo = PharmacyResponseRepository(self.db)
        response = response_repo.get_by_id(response_id)
        if response is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Pharmacy response not found.",
            )
        if str(response.request_id) != str(request.id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Pharmacy response does not belong to this medication request.",
            )

        # 7. Reject if expired (technically still 'active' but past deadline).
        if to_aware_utc(request.expires_at) <= utcnow():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Medication request has expired.",
            )

        # 8. ATOMIC conditional UPDATE — guard by status='active' so concurrent
        #    accepters and the scheduler can't both win.
        updated = self.repo.mark_pending_fulfillment_atomic(
            request.id, str(response.id)
        )
        if updated == 0:
            self.db.flush()
            fresh = self.repo.get_by_id(str(request.id))
            if fresh is not None and fresh.status == "fulfilled":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Medication request has already been fulfilled.",
                )
            if fresh is not None and fresh.status == "pending_fulfillment":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "You already accepted a response for this request. "
                        "Cancel that acceptance before accepting another."
                    ),
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Medication request is no longer active.",
            )

        # 9. Refresh so the returned object reflects pending_fulfillment.
        self.db.flush()
        accepted = self.repo.get_by_id(str(request.id))

        # 9b. Commit the transition FIRST (same commit-before-notify
        #     ordering as respond_to_request): any SSE-triggered refetch
        #     must read the new state, never pre-commit rows.
        self.db.commit()

        # 10. Side-effects (best-effort, savepoint-protected).
        notifier = NotificationService(self.db)
        target = {"request_id": str(request.id)}
        # Notify the accepted pharmacist — they need to confirm fulfilment.
        notifier.notify_user(
            user_id=response.pharmacist_id,
            type_=TYPE_ACCEPTANCE_PENDING,
            title=ACCEPTANCE_PENDING_TITLE,
            message=ACCEPTANCE_PENDING_PHARMACIST_MESSAGE,
            data=target,
        )
        # Notify the patient — confirm the acceptance and what happens next.
        notifier.notify_user(
            user_id=patient.id,
            type_=TYPE_ACCEPTANCE_PENDING,
            title=ACCEPTANCE_PENDING_TITLE,
            message=ACCEPTANCE_PENDING_PATIENT_MESSAGE,
            data=target,
        )

        # 11. Audit (best-effort).
        self.audit.log_action(
            action="response_accepted",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=patient.id,
            entity_id=accepted.id,
            details=(
                f"Patient accepted pharmacy response {response.id}; "
                "waiting on pharmacist confirmation."
            ),
        )

        # 12. Second commit for the notifications + audit.
        self.db.commit()
        return accepted

    def confirm_fulfillment(
        self,
        request_id: str,
        actor: User,
    ) -> MedicationRequest:
        """Confirm the request is fulfilled (either party).

        Phase 17 (extended) — either the responding pharmacist OR the
        patient who owns the request can call this. Transitions
        ``pending_fulfillment`` to ``fulfilled``, stamps ``fulfilled_at`` /
        ``fulfilled_by_response_id``, and bumps ``fulfillment_cycles``.
        Capped at 2 confirm cycles — the 3rd attempt returns 409.
        """
        # 1. Request must exist.
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Caller authorisation. We check this BEFORE the status check
        #    so an unauthorized caller never sees a 409 ("already
        #    fulfilled") reveal. The owner-or-accepted-pharmacist rule
        #    is independent of the request's lifecycle state — the 403
        #    fires before we know whether the request is in
        #    pending_fulfillment, active, or already fulfilled. This is
        #    intentional: the existence of the accepted_response_id and
        #    the response are the only things we need to authorize.
        if request.accepted_response_id is not None:
            # The request has an accepted response — resolve it and check
            # the caller against the (pharmacist_id, patient_id) tuple.
            response = (
                PharmacyResponseRepository(self.db)
                .get_by_id(str(request.accepted_response_id))
            )
            if response is None:
                raise HTTPException(
                    status_code=status.HTTP_404_NOT_FOUND,
                    detail="Accepted response not found.",
                )
            is_accepted_pharmacist = str(response.pharmacist_id) == str(actor.id)
            is_owning_patient = str(request.patient_id) == str(actor.id)
            if not (is_accepted_pharmacist or is_owning_patient):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        "Only the pharmacy whose response was accepted, or "
                        "the patient who owns the request, can confirm "
                        "fulfilment."
                    ),
                )
            actor_role = "pharmacist" if is_accepted_pharmacist else "patient"
        else:
            # No accepted response — the request is still active (or
            # was never accepted). Only the owning patient can be a
            # legitimate caller here; anyone else (including a
            # pharmacist who responded but wasn't accepted) gets 403.
            if str(request.patient_id) != str(actor.id):
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail=(
                        "Only the patient who owns the request can confirm "
                        "fulfilment."
                    ),
                )
            # Patient owns the request but no accepted response yet.
            # Fall through to the status check below; it will produce the
            # 409 ("patient has not accepted a response yet") — the
            # correct, helpful message for the owner.
            response = None
            actor_role = "patient"

        # 3. Request must be in pending_fulfillment — anything else is a
        #    409 with a specific message so the client can correct its
        #    state.
        if request.status != "pending_fulfillment":
            if request.status == "fulfilled":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Medication request has already been fulfilled.",
                )
            if request.status == "active":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "The patient has not accepted a response yet; nothing "
                        "to confirm."
                    ),
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Medication request is no longer pending fulfilment.",
            )

        # Defence in depth — at this point accepted_response_id must be
        # non-null (pending_fulfillment only happens after accept).
        assert response is not None and request.accepted_response_id is not None

        # 4. ATOMIC conditional UPDATE — guarded by status, the accepted id,
        #    AND fulfillment_cycles < 2. Bumps the cycle counter so the 3rd
        #    confirm attempt returns 0 rows and we surface a 409.
        updated = self.repo.mark_confirmed_fulfillment_atomic(
            request.id, str(response.id)
        )
        if updated == 0:
            self.db.flush()
            fresh = self.repo.get_by_id(str(request.id))
            # The cycle cap is the most specific reason for a 0-row update
            # on a request that's still in pending_fulfillment. Check it
            # FIRST so the client gets a useful error message.
            if fresh is not None and fresh.fulfillment_cycles >= 2:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "This request has reached the maximum of 2 "
                        "confirmation cycles."
                    ),
                )
            if fresh is not None and fresh.status == "fulfilled":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="Medication request has already been fulfilled.",
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "The patient cancelled their acceptance before the "
                    "confirmation could be applied. The request is open again."
                ),
            )

        # 5. Refresh so the returned object reflects fulfilled. Expire the
        #    cached row first so the next get_by_id() actually re-queries
        #    (otherwise the ORM returns the in-memory object with the
        #    pre-UPDATE fulfillment_cycles value, which would also leak
        #    into the audit log and the response payload).
        self.db.expire(request)
        self.db.flush()
        fulfilled = self.repo.get_by_id(str(request.id))

        # 5b. Commit the transition FIRST (commit-before-notify — see
        #     respond_to_request): SSE-triggered refetches must read the
        #     new state, never pre-commit rows.
        self.db.commit()

        # 6. Side-effects (best-effort).
        notifier = NotificationService(self.db)
        target = {"request_id": str(request.id)}
        # Patient learns their prescription is fulfilled.
        notifier.notify_user(
            user_id=fulfilled.patient_id,
            type_=TYPE_FULFILLMENT_CONFIRMED,
            title=FULFILLMENT_CONFIRMED_TITLE,
            message=FULFILLMENT_CONFIRMED_PATIENT_MESSAGE,
            data=target,
        )
        # Responding pharmacist always gets a confirmation of fulfilment —
        # when the patient confirmed, this is the notification the
        # pharmacist needs to know the request is closed.
        notifier.notify_user(
            user_id=response.pharmacist_id,
            type_=TYPE_FULFILLMENT_CONFIRMED,
            title=FULFILLMENT_CONFIRMED_TITLE,
            message=FULFILLMENT_CONFIRMED_PHARMACIST_MESSAGE,
            data=target,
        )

        # 7. Audit (best-effort). The actor_role is recorded so analytics
        #    can segment pharmacist- vs patient-confirmed fulfilments.
        # F10 — also publishes the fulfilment event to the admin
        # operations feed so the live timeline reflects the change
        # without waiting for the next page load.
        self.audit.log_action_and_publish(
            action="request_fulfilled",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=actor.id,
            entity_id=fulfilled.id,
            details=(
                f"{actor_role.capitalize()} confirmed fulfilment via "
                f"response {response.id}. "
                f"fulfillment_cycles={fulfilled.fulfillment_cycles}."
            ),
        )

        # 8. Second commit for the notifications + audit.
        self.db.commit()
        return fulfilled

    def undo_fulfillment(
        self,
        request_id: str,
        actor: User,
    ) -> MedicationRequest:
        """Re-open a fulfilled request (either party).

        The other party (the one who did NOT click undo) is notified that
        the fulfilment was reversed. Cycle count is preserved — a request
        that has been confirmed twice can no longer be re-confirmed even
        after an undo.
        """
        # 1. Request must exist.
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Caller authorisation — either the accepted pharmacist or the
        #    patient who owns the request. Everyone else gets 403.
        #
        #    Auth runs BEFORE the status check (mirroring confirm_fulfillment)
        #    so an unauthorized caller never sees a 409 reveal the request's
        #    lifecycle state ("active" / "pending_fulfillment" / "cancelled").
        #    Both the patient_id and accepted_response_id are available as soon
        #    as the request row is loaded, so the check needs no status info.
        accepted_response_id = (
            str(request.accepted_response_id)
            if request.accepted_response_id is not None
            else None
        )
        is_owning_patient = str(request.patient_id) == str(actor.id)
        response = None
        is_accepted_pharmacist = False
        if accepted_response_id is not None:
            response = (
                PharmacyResponseRepository(self.db)
                .get_by_id(accepted_response_id)
            )
            if response is None:
                # The accepted response row is gone. For an authorized caller
                # (owning patient) this is a genuine 404; for anyone else we
                # still fall through to the 403 below so existence isn't leaked.
                if is_owning_patient:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Accepted response not found.",
                    )
            else:
                is_accepted_pharmacist = str(response.pharmacist_id) == str(actor.id)
        if not (is_accepted_pharmacist or is_owning_patient):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Only the pharmacy whose response was accepted, or the "
                    "patient who owns the request, can undo fulfilment."
                ),
            )
        actor_role = "pharmacist" if is_accepted_pharmacist else "patient"

        # 3. Request must be in fulfilled — anything else is a 409. Runs after
        #    auth so only an authorized caller learns the status.
        if request.status != "fulfilled":
            if request.status == "active":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "This request is open; nothing to undo. The pharmacy "
                        "hasn't confirmed fulfilment yet."
                    ),
                )
            if request.status == "pending_fulfillment":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "This request is waiting on the pharmacy to confirm; "
                        "cancel your acceptance instead of undoing."
                    ),
                )
            if request.status == "cancelled":
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This request was cancelled.",
                )
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This request is no longer fulfilled.",
            )

        # Defence in depth — we're in fulfilled, so an accepted response must
        # exist and have been resolved above.
        assert response is not None and request.accepted_response_id is not None

        # 4. ATOMIC rollback. Guard by status='fulfilled' so a concurrent
        #    undo from the other party, or a future cancel path, can't be
        #    silently overwritten.
        updated = self.repo.clear_fulfillment_atomic(request.id)
        if updated == 0:
            self.db.flush()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "This request is no longer fulfilled (the other party "
                    "may have already undone it)."
                ),
            )

        # 5. Refresh so the returned object reflects the new state. Expire
        #    the cached row so the next get_by_id() re-queries the DB
        #    rather than returning the pre-UPDATE in-memory object.
        self.db.expire(request)
        self.db.flush()
        reopened = self.repo.get_by_id(str(request.id))

        # 5b. Commit the transition FIRST (commit-before-notify — see
        #     respond_to_request): SSE-triggered refetches must read the
        #     new state, never pre-commit rows.
        self.db.commit()

        # 6. Side-effects (best-effort). The OTHER party gets a
        #    "fulfillment_reversed" notification so they're not left
        #    wondering why a fulfilled request re-opened. The actor does
        #    NOT get a notification (they just clicked the button).
        notifier = NotificationService(self.db)
        target = {"request_id": str(request.id)}
        if actor_role == "patient":
            # Actor was the patient — notify the responding pharmacist.
            notifier.notify_user(
                user_id=response.pharmacist_id,
                type_=TYPE_FULFILLMENT_REVERSED,
                title=FULFILLMENT_REVERSED_TITLE,
                message=FULFILLMENT_REVERSED_PHARMACIST_MESSAGE,
                data=target,
            )
        else:
            # Actor was the responding pharmacist — notify the patient.
            notifier.notify_user(
                user_id=request.patient_id,
                type_=TYPE_FULFILLMENT_REVERSED,
                title=FULFILLMENT_REVERSED_TITLE,
                message=FULFILLMENT_REVERSED_PATIENT_MESSAGE,
                data=target,
            )

        # 7. Audit (best-effort).
        # F10 — also publishes the undo event to the admin operations
        # feed. Same pattern as the fulfilled branch: the audit row
        # is the source of truth, the publish is a UX hint.
        self.audit.log_action_and_publish(
            action="request_fulfillment_reversed",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=actor.id,
            entity_id=reopened.id,
            details=(
                f"{actor_role.capitalize()} reversed fulfilment. "
                f"Request re-opened to active."
            ),
        )

        # 8. Second commit for the notification + audit.
        self.db.commit()
        return reopened

    def cancel_acceptance(
        self,
        request_id: str,
        patient: User,
    ) -> MedicationRequest:
        """Patient rolls back their acceptance.

        Phase 17 — moves the request from ``pending_fulfillment`` back to
        ``active`` and clears ``accepted_response_id``. The previously-accepted
        pharmacist is notified so they're not left hanging.
        """
        # 1. Request must exist.
        request = self.repo.get_by_id(request_id)
        if request is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Medication request not found.",
            )

        # 2. Patient must own the request.
        if str(request.patient_id) != str(patient.id):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You do not own this medication request.",
            )

        # 3. Request must be in pending_fulfillment.
        if request.status != "pending_fulfillment":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=(
                    "Cancellation is only valid while the request is waiting "
                    "on pharmacist confirmation."
                ),
            )

        # 4. Capture the pharmacist id BEFORE the rollback so we can notify
        #    them after the transition commits.
        previously_accepted_response_id = (
            str(request.accepted_response_id)
            if request.accepted_response_id is not None
            else None
        )
        previously_accepted_pharmacist_id: str | None = None
        if previously_accepted_response_id is not None:
            response = (
                PharmacyResponseRepository(self.db)
                .get_by_id(previously_accepted_response_id)
            )
            if response is not None:
                previously_accepted_pharmacist_id = str(response.pharmacist_id)

        # 5. ATOMIC conditional UPDATE — guard by status='pending_fulfillment'
        #    so a concurrent confirm-fulfilment from the pharmacist cannot be
        #    silently overwritten.
        updated = self.repo.clear_acceptance_atomic(request.id)
        if updated == 0:
            self.db.flush()
            fresh = self.repo.get_by_id(str(request.id))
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

        # 6. Refresh.
        self.db.flush()
        cancelled = self.repo.get_by_id(str(request.id))

        # 6b. Commit the transition FIRST (commit-before-notify — see
        #     respond_to_request): SSE-triggered refetches must read the
        #     new state, never pre-commit rows.
        self.db.commit()

        # 7. Side-effects (best-effort).
        if previously_accepted_pharmacist_id is not None:
            NotificationService(self.db).notify_user(
                user_id=previously_accepted_pharmacist_id,
                type_=TYPE_ACCEPTANCE_CANCELLED,
                title=ACCEPTANCE_CANCELLED_TITLE,
                message=ACCEPTANCE_CANCELLED_PHARMACIST_MESSAGE,
                data={"request_id": str(request.id)},
            )

        # 8. Audit (best-effort).
        # F10 — publish to admin operations feed (live event for the
        # "request cancelled" line in the timeline).
        self.audit.log_action_and_publish(
            action="acceptance_cancelled",
            entity_type=ENTITY_MEDICATION_REQUEST,
            actor_user_id=patient.id,
            entity_id=cancelled.id,
            details=(
                f"Patient cancelled acceptance of response "
                f"{previously_accepted_response_id}."
            ),
        )

        # 9. Second commit for the notification + audit.
        self.db.commit()
        return cancelled

    # --- search & filter ---

    VALID_SEARCH_STATUSES = {
        "active",
        "pending_fulfillment",
        "fulfilled",
        "expired",
        "cancelled",
    }

    def search_requests(
        self,
        *,
        viewer: User | None = None,
        search: str | None = None,
        status_filter: str | None = None,
        created_after: datetime | None = None,
        created_before: datetime | None = None,
        limit: int = 100,
        offset: int = 0,
        request_type: str | None = None,
    ) -> list[MedicationRequest] | list[MedicationRequestPublicItem]:
        """Search and filter medication requests.

        Validates ``status_filter`` against the allowed lifecycle values, then
        delegates to the repository. Returns ORM objects when ``viewer`` is
        None; when a pharmacist viewer is passed it returns the privacy-safe
        ``MedicationRequestPublicItem`` list with the phone-perk-aware patient
        variant.

        The pharmacist's ``wilaya_codes`` (from their profile) scope the
        returned rows to requests that share at least one code. A legacy
        pharmacist with no wilaya_codes set (NULL in the DB) sees nothing
        here (fail-closed) — they must re-save their profile to opt in.

        ``request_type`` narrows the result to one type ("prescription" or
        "medication"). The pharmacist feed uses this for the per-type
        tabs; ``None`` keeps the existing behaviour (both types).

        Note: the parameter is named ``status_filter`` (not ``status``) to
        avoid shadowing the ``fastapi.status`` module used for HTTP status
        codes elsewhere in this file.
        """
        if status_filter is not None and status_filter not in self.VALID_SEARCH_STATUSES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Invalid status '{status_filter}'. "
                    f"Valid: {sorted(self.VALID_SEARCH_STATUSES)}."
                ),
            )
        if request_type is not None and request_type not in REQUEST_TYPES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    f"Invalid request_type '{request_type}'. "
                    f"Valid: {sorted(REQUEST_TYPES)}."
                ),
            )
        pharmacist_codes = self._viewer_wilaya_codes(viewer)
        rows = self.repo.search_requests(
            search=search,
            status=status_filter,
            created_after=created_after,
            created_before=created_before,
            limit=limit,
            offset=offset,
            pharmacist_wilaya_codes=pharmacist_codes,
            request_type=request_type,
        )
        if viewer is None or viewer.role != "pharmacist":
            return rows
        return _to_public_items(self.db, viewer, rows)

    # --- expiration scheduler ---

    def expire_requests(self) -> int:
        """Expire all active requests whose expiry has passed, in one batch.

        Commit-before-notify design (see respond_to_request): the bulk
        UPDATE commits FIRST so SSE-triggered refetches read expired
        rows, then notifications + audit commit second:

          1. DB-filtered candidate set (id + patient_id only).
          2. Single atomic bulk UPDATE to status='expired', guarded by current
             DB state (status='active' AND expires_at < now at UPDATE time),
             committed immediately.
          3. Best-effort per-patient notifications — each flushed inside its own
             SAVEPOINT and swallowed on failure, so a notification problem can
             neither abort the expiration nor leak as an orphan commit.
          4. One batch audit record (also savepoint-protected / best-effort).
          5. Second commit of the notifications + audit.

        No actor — this runs unattended (scheduler/CLI), so actor_user_id=None.
        Returns the number of requests expired.
        """
        now = datetime.now(timezone.utc)

        # 1. Candidates (DB-filtered; loads only id + patient_id).
        candidates = self.repo.get_expired_active_requests(now)
        if not candidates:
            return 0

        request_ids = [str(r.id) for r in candidates]

        try:
            # 2. Single atomic bulk UPDATE.
            count = self.repo.bulk_expire_requests(request_ids, now)

            # 2b. Commit the expirations FIRST (commit-before-notify —
            #     see respond_to_request): SSE-triggered refetches must
            #     read the new state, never pre-commit rows.
            self.db.commit()
        except Exception:
            # Only a bulk-UPDATE DB failure reaches here. Roll back so
            # nothing partially persists.
            self.db.rollback()
            raise

        try:
            # 3. Best-effort notifications. Each notify_user opens its own
            #    SAVEPOINT and swallows any failure, so these cannot raise into
            #    this transaction or roll it back.
            notifier = NotificationService(self.db)
            for request in candidates:
                notifier.notify_user(
                    user_id=request.patient_id,
                    type_=TYPE_REQUEST_EXPIRED,
                    title=EXPIRED_TITLE,
                    message=EXPIRED_MESSAGE,
                    data={"request_id": str(request.id)},
                )

            # 4. One batch audit record (best-effort; savepoint-protected).
            # F10 — also publishes the batch-expiry event to the admin
            # operations feed. One event per batch (NOT one per
            # request) — the dashboard renders the batch as a single
            # line item with the count in the description; the
            # individual requests are visible in the historical page
            # (which derives expiry from medication_requests.status +
            # medication_requests.expires_at if the user wants the
            # row-level view).
            self.audit.log_action_and_publish(
                action="requests_expired_batch",
                entity_type=ENTITY_MEDICATION_REQUEST,
                actor_user_id=None,
                entity_id=None,
                details=f"Expired {count} requests",
            )

            # 5. Second commit for the notifications + audit. The
            #    expirations themselves are already durable (step 2b);
            #    a failure here only loses best-effort side effects.
            self.db.commit()
        except Exception:
            # Notifications/audit failures are swallowed inside their
            # savepoints, so only this final commit itself can raise.
            # The expirations stay durable (committed in step 2b).
            self.db.rollback()
            raise

        return count
