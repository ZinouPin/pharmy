"""Pharmacist onboarding (Objective 3).

Registers a pharmacist: creates the User (status=pending) AND their
PharmacistProfile (with the uploaded proof document) in a single
transaction, so the moderation workflow (list_pending_pharmacists → admin
approval → document viewing) is functional end-to-end.

Before this, pharmacist registration created only a User with no profile,
so the pharmacist never appeared in the pending queue and could never be
approved — the entire pharmacist side of the product was dead.
"""
import re
import uuid
from pathlib import Path

from fastapi import HTTPException, UploadFile, status
from sqlalchemy.orm import Session

from app.core.algeria import codes_to_csv, normalise_wilaya_codes
from app.core.config import settings
from app.core.security import hash_password
from app.models.pharmacist_profile import PharmacistProfile
from app.models.user import User
from app.repositories.pharmacist_profile_repository import PharmacistProfileRepository
from app.repositories.user_repository import UserRepository
from app.services.audit_log_service import AuditLogService, ENTITY_USER

# Allowed proof-document types. Broader than medication images (which are
# image-only) because proof documents are commonly PDFs.
ALLOWED_DOC_TYPES = {
    "application/pdf",
    "image/jpeg",
    "image/png",
    "image/webp",
}
ALLOWED_DOC_EXTS = {"pdf", "jpg", "jpeg", "png", "webp"}
MAX_DOC_BYTES = 10 * 1024 * 1024  # 10 MB
DOC_UPLOAD_SUBDIR = "pharmacist_documents"

# Field length limits (mirror the model's column sizes).
NAME_MAX = 100
PHONE_MAX = 32
PHARMACY_NAME_MAX = 200
PHARMACY_ADDRESS_MAX = 300
PASSWORD_MIN = 7
PASSWORD_MAX = 255
# Max wilaya codes a pharmacist can subscribe to. Algeria has 69; we cap
# well above that to allow neighbouring-country extensions later but
# bound the storage column + matching cost.
WILAYA_CODES_MAX = 30

# Mirrors the schema layer so this service can be invoked from non-HTTP paths
# (CLI, tests) and still enforce the same constraint.
_PHONE_REGEX = re.compile(r"^0\d{9}$")


def _validate_str_field(value: str, field: str, max_len: int) -> str:
    if value is None or not str(value).strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field} is required.",
        )
    value = str(value).strip()
    if len(value) > max_len:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"{field} must be at most {max_len} characters.",
        )
    return value


def _validate_phone(phone: str) -> str:
    if not _PHONE_REGEX.match(phone or ""):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="A valid phone number is required.",
        )
    return phone


def _validate_wilaya_codes(codes: list[str] | tuple[str, ...] | None) -> str:
    """Validate, normalise, and CSV-pack a list of wilaya codes.

    Raises HTTP 422 if any code is unknown, the list is empty, or the
    list exceeds ``WILAYA_CODES_MAX``. Returns the canonical
    comma-separated form ready for the DB column.
    """
    if not codes:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="At least one wilaya is required.",
        )
    if len(codes) > WILAYA_CODES_MAX:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=f"At most {WILAYA_CODES_MAX} wilayas allowed.",
        )
    try:
        normalised = normalise_wilaya_codes(list(codes))
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail=str(exc),
        ) from exc
    return codes_to_csv(normalised)


class PharmacistRegistrationService:
    """Orchestrates pharmacist registration with proof-document upload."""

    def __init__(self, db: Session) -> None:
        self.db = db
        self.user_repo = UserRepository(db)
        self.profile_repo = PharmacistProfileRepository(db)
        self.audit = AuditLogService(db)

    def register_pharmacist(
        self,
        *,
        name: str,
        phone: str,
        password: str,
        pharmacy_name: str,
        pharmacy_address: str,
        wilaya_codes: list[str],
        proof_document: UploadFile,
    ) -> User:
        # --- validate text fields ---
        name = _validate_str_field(name, "name", NAME_MAX)
        # Phone format is enforced by the Form parser regex on the route; this
        # is defence-in-depth for non-HTTP callers.
        phone = _validate_phone(_validate_str_field(phone, "phone", PHONE_MAX))
        if password is None or len(password) < PASSWORD_MIN or len(password) > PASSWORD_MAX:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Password must be {PASSWORD_MIN}-{PASSWORD_MAX} characters.",
            )
        pharmacy_name = _validate_str_field(
            pharmacy_name, "pharmacy_name", PHARMACY_NAME_MAX
        )
        pharmacy_address = _validate_str_field(
            pharmacy_address, "pharmacy_address", PHARMACY_ADDRESS_MAX
        )
        wilaya_csv = _validate_wilaya_codes(wilaya_codes)

        # --- phone uniqueness ---
        if self.user_repo.get_by_phone(phone) is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Phone already registered",
            )

        # --- save the proof document BEFORE creating rows so a failed upload
        #     never leaves a half-written user/profile pair ---
        doc_path = self._save_document(proof_document)

        # --- create user + profile in one transaction ---
        user = User(
            name=name,
            phone=phone,
            password_hash=hash_password(password),
            role="pharmacist",
            status="pending",
        )
        created_user = self.user_repo.create(user)

        profile = PharmacistProfile(
            user_id=created_user.id,
            pharmacy_name=pharmacy_name,
            pharmacy_address=pharmacy_address,
            wilaya_codes=wilaya_csv,
            proof_document_path=doc_path,
        )
        self.profile_repo.create(profile)

        self.audit.log_action(
            action="pharmacist_registered",
            entity_type=ENTITY_USER,
            actor_user_id=created_user.id,
            entity_id=created_user.id,
            details="Pharmacist registered with proof document; pending review.",
        )

        # Single commit of user + profile + audit. Repos flush only.
        self.db.commit()
        return created_user

    def _save_document(self, document: UploadFile) -> str:
        """Validate and persist the proof document; return its relative path.

        Mirrors MedicationRequestService._save_image but allows PDFs in
        addition to images (proof documents are commonly PDFs).
        """
        # Content type check (client-declared; validated further by extension).
        ctype = (document.content_type or "").lower()
        if ctype not in ALLOWED_DOC_TYPES:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail=(
                    f"Unsupported document type '{ctype}'. "
                    "Allowed: pdf, jpg, jpeg, png, webp."
                ),
            )

        # Extension check as a secondary defense.
        ext = Path(document.filename or "").suffix.lower().lstrip(".")
        if ext not in ALLOWED_DOC_EXTS:
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Document must be pdf, jpg, jpeg, png, or webp.",
            )

        # Size check (single read into memory; 10 MB cap is safe).
        data = document.file.read()
        if len(data) > MAX_DOC_BYTES:
            raise HTTPException(
                status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                detail="Document exceeds the 10 MB size limit.",
            )
        if not data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Document is empty.",
            )

        # Phase 16 (M4): sniff the ACTUAL bytes — reject renamed executables,
        # polyglots, and any file whose content doesn't match its declared type.
        from app.core.filevalidation import content_matches_declared

        if not content_matches_declared(ctype, data):
            raise HTTPException(
                status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
                detail="Document content does not match its declared type.",
            )

        # Phase F8.5 Part 4: strip EXIF for image proof documents. PDFs are
        # passed through (PDFs have their own metadata model that is out of
        # scope for F8.5). ``strip_exif`` returns the original bytes on
        # parse failure, so a malformed image still uploads successfully.
        if ctype != "application/pdf":
            from app.core.image_sanitizer import strip_exif

            data = strip_exif(data, ctype)

        # Persist via the Storage abstraction (Phase F8.6 Part 1). The
        # original filename (which may contain PII or traversal sequences)
        # is never written to disk or stored in the DB — we generate a
        # UUID name and the storage layer is responsible for writing the
        # bytes wherever STORAGE_BACKEND says.
        import tempfile as _tempfile
        from app.core.storage import get_storage

        filename = f"{uuid.uuid4().hex}.{ext}"
        with _tempfile.NamedTemporaryFile(
            prefix="pharmy-doc-", suffix=f".{ext}", delete=False
        ) as tf:
            tf.write(data)
            tmp_source = tf.name
        try:
            key = get_storage().save(DOC_UPLOAD_SUBDIR, filename, tmp_source)
        except Exception:
            # Phase F9.1 Part 3: business metric — proof document upload
            # failed at the storage layer.
            try:
                from app.core.metrics import uploads_total

                uploads_total.labels(
                    type="proof_document", status="failed"
                ).inc()
            except Exception:  # noqa: BLE001
                pass
            raise
        finally:
            try:
                Path(tmp_source).unlink()
            except FileNotFoundError:
                pass

        # Phase F9.1 Part 3: business metric — proof document persisted.
        try:
            from app.core.metrics import uploads_total

            uploads_total.labels(
                type="proof_document", status="success"
            ).inc()
        except Exception:  # noqa: BLE001
            pass

        return key
