"""Open Services directory: patient listings + admin entry management.

Pharmacy effective-OPEN (all required):
  approved account + manual ``is_open`` + ``last_seen_at`` within
  ``PRESENCE_THRESHOLD_SECONDS`` (+ wilaya match at query time).

Directory entries (dentist/doctor/clinic) are admin-curated:
  ``is_active`` + ``is_open`` (+ kind/wilaya/search filters).

Dual-location rule everywhere: the patient sees the visible address;
admin GPS drives distance sorting + directions and is never exposed
(no coordinates, no internal IDs on the patient wire — only the row
UUID for entries, which React needs as a list key, same as request
UUIDs elsewhere).
"""
from __future__ import annotations

import math
import uuid

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.core.algeria import is_valid_wilaya_code
from app.core.timeutil import utcnow
from app.models.open_service_entry import OpenServiceEntry
from app.models.user import User
from app.repositories.open_service_entry_repository import (
    OpenServiceEntryRepository,
)
from app.repositories.pharmacist_profile_repository import (
    PharmacistProfileRepository,
)
from app.schemas.open_services import (
    ENTRY_KINDS,
    OpenEntryAdminRead,
    OpenEntryCreate,
    OpenEntryPatientRead,
    OpenEntryUpdate,
    OpenPharmacyRead,
)
from app.services.audit_log_service import AuditLogService
from app.services.presence_service import is_fresh

ENTITY_OPEN_SERVICE_ENTRY = "open_service_entry"

EARTH_RADIUS_KM = 6371.0


def haversine_km(
    lat1: float, lng1: float, lat2: float, lng2: float
) -> float:
    """Great-circle distance in km between two admin-GPS points."""
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lng2 - lng1)
    a = (
        math.sin(dphi / 2) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def build_directions_url(
    *,
    gps_latitude: float | None,
    gps_longitude: float | None,
    address: str,
) -> str:
    """Ready-to-open Google Maps directions URL.

    GPS-based when the admin set coordinates (same ``dir/?api=1``
    handoff as the navigation perk); visible-address fallback
    otherwise (Google geocodes client-side). The coordinates live only
    in the link target — never rendered as text.
    """
    if gps_latitude is not None and gps_longitude is not None:
        dest = f"{gps_latitude},{gps_longitude}"
    else:
        dest = address
    from urllib.parse import quote

    # Comma stays literal (Google accepts it; keeps GPS URLs readable).
    return f"https://www.google.com/maps/dir/?api=1&destination={quote(dest, safe=',')}"


class OpenServicesService:
    def __init__(self, db: Session) -> None:
        self.db = db
        self.profile_repo = PharmacistProfileRepository(db)
        self.entry_repo = OpenServiceEntryRepository(db)
        self.audit = AuditLogService(db)

    # ---------------------------------------------------------- pharmacies

    def list_open_pharmacies(
        self,
        *,
        wilaya_code: str,
        patient_latitude: float | None = None,
        patient_longitude: float | None = None,
        search: str | None = None,
        limit: int = 100,
    ) -> list[OpenPharmacyRead]:
        """Effectively-open pharmacies in ONE wilaya for the patient feed.

        Strict wilaya scoping: only profiles whose targeting set contains
        the selected code (same CSV-intersection semantic as the request
        feed — the only wilaya data a profile carries). Search matches
        the pharmacy name (escaped LIKE).
        """
        if not is_valid_wilaya_code(wilaya_code):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown wilaya code: {wilaya_code!r}",
            )
        if (patient_latitude is None) != (patient_longitude is None):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="patient_latitude and patient_longitude must be sent together.",
            )
        if patient_latitude is not None and (
            not -90 <= patient_latitude <= 90
            or not -180 <= patient_longitude <= 180  # type: ignore[operator]
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Invalid patient coordinates.",
            )

        # ONE joined query: approved pharmacists + profiles with the
        # manual flag on and the wilaya in their targeting set. Freshness
        # (datetime comparison across SQLite/Postgres) is evaluated in
        # Python via is_fresh() — the candidate set is bounded to one
        # wilaya's open pharmacies.
        from app.models.pharmacist_profile import PharmacistProfile

        query = (
            self.db.query(User, PharmacistProfile)
            .join(PharmacistProfile, PharmacistProfile.user_id == User.id)
            .filter(
                User.role == "pharmacist",
                User.status == "approved",
                PharmacistProfile.is_open == True,  # noqa: E712
                PharmacistProfile.wilaya_codes.like(
                    f"%,{wilaya_code},%", escape="\\"
                ),
            )
        )
        if search and search.strip():
            from app.repositories.open_service_entry_repository import (
                _escape_like_pattern as _esc,
            )

            token = f"%{_esc(search.strip())}%"
            query = query.filter(
                PharmacistProfile.pharmacy_name.like(token, escape="\\")
            )
        candidates = query.limit(max(limit * 4, limit)).all()

        now = utcnow()
        open_rows = [
            (user, profile)
            for user, profile in candidates
            if is_fresh(profile.last_seen_at, now=now)
        ][:limit]

        with_gps: list[tuple[float, User, object]] = []
        without_gps: list[tuple[User, object]] = []
        for user, profile in open_rows:
            if (
                patient_latitude is not None
                and profile.gps_latitude is not None
                and profile.gps_longitude is not None
            ):
                dist = haversine_km(
                    patient_latitude,
                    patient_longitude,  # type: ignore[arg-type]
                    profile.gps_latitude,
                    profile.gps_longitude,
                )
                with_gps.append((dist, user, profile))
            else:
                without_gps.append((user, profile))
        with_gps.sort(key=lambda t: t[0])
        without_gps.sort(key=lambda t: t[1].pharmacy_name.lower())

        out: list[OpenPharmacyRead] = []
        for dist, user, profile in with_gps:
            out.append(
                OpenPharmacyRead(
                    pharmacy_name=profile.pharmacy_name,
                    phone=user.phone,
                    pharmacy_address=profile.pharmacy_address,
                    distance_km=round(dist, 1),
                    directions_url=build_directions_url(
                        gps_latitude=profile.gps_latitude,
                        gps_longitude=profile.gps_longitude,
                        address=profile.pharmacy_address,
                    ),
                )
            )
        for user, profile in without_gps:
            out.append(
                OpenPharmacyRead(
                    pharmacy_name=profile.pharmacy_name,
                    phone=user.phone,
                    pharmacy_address=profile.pharmacy_address,
                    distance_km=None,
                    directions_url=build_directions_url(
                        gps_latitude=profile.gps_latitude,
                        gps_longitude=profile.gps_longitude,
                        address=profile.pharmacy_address,
                    ),
                )
            )
        return out

    # ------------------------------------------------------------ entries

    def _entry_or_404(self, entry_id: str) -> OpenServiceEntry:
        try:
            uid = uuid.UUID(str(entry_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Entry not found.",
            )
        entry = self.entry_repo.get_by_id(uid)
        if entry is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Entry not found.",
            )
        return entry

    def create_entry(
        self, payload: OpenEntryCreate, *, actor: User
    ) -> OpenEntryAdminRead:
        if payload.kind not in ENTRY_KINDS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown entry kind: {payload.kind!r}",
            )
        entry = OpenServiceEntry(
            kind=payload.kind,
            name=payload.name.strip(),
            phone=payload.phone.strip(),
            specialty=payload.specialty.strip()
            if payload.specialty
            else None,
            clinic_name=payload.clinic_name.strip()
            if payload.clinic_name
            else None,
            description=payload.description.strip()
            if payload.description
            else None,
            address=payload.address.strip(),
            gps_latitude=payload.gps_latitude,
            gps_longitude=payload.gps_longitude,
            wilaya_code=payload.wilaya_code,
            is_open=payload.is_open,
            is_active=True,
        )
        self.entry_repo.add(entry)
        self.audit.log_action(
            action="open_service_entry_created",
            entity_type=ENTITY_OPEN_SERVICE_ENTRY,
            actor_user_id=actor.id,
            entity_id=entry.id,
            details=f"Admin created {entry.kind} entry {entry.name!r}.",
        )
        self.db.commit()
        self.db.refresh(entry)
        return OpenEntryAdminRead.model_validate(entry)

    def update_entry(
        self, entry_id: str, payload: OpenEntryUpdate, *, actor: User
    ) -> OpenEntryAdminRead:
        entry = self._entry_or_404(entry_id)
        data = payload.model_dump(exclude_unset=True)
        # Address and GPS are independent: only sent fields change.
        for field in (
            "name",
            "phone",
            "specialty",
            "clinic_name",
            "description",
            "address",
            "gps_latitude",
            "gps_longitude",
            "wilaya_code",
            "is_open",
            "is_active",
        ):
            if field in data:
                value = data[field]
                if isinstance(value, str):
                    value = value.strip()
                setattr(entry, field, value)
        entry.updated_at = utcnow()
        self.entry_repo.flush()
        self.audit.log_action(
            action="open_service_entry_updated",
            entity_type=ENTITY_OPEN_SERVICE_ENTRY,
            actor_user_id=actor.id,
            entity_id=entry.id,
            details=f"Admin updated {entry.kind} entry {entry.name!r}.",
        )
        self.db.commit()
        self.db.refresh(entry)
        return OpenEntryAdminRead.model_validate(entry)

    def disable_entry(self, entry_id: str, *, actor: User) -> OpenEntryAdminRead:
        """Soft-delete: inactive + closed (history preserved, never
        surfaced again)."""
        entry = self._entry_or_404(entry_id)
        entry.is_active = False
        entry.is_open = False
        entry.updated_at = utcnow()
        self.entry_repo.flush()
        self.audit.log_action(
            action="open_service_entry_disabled",
            entity_type=ENTITY_OPEN_SERVICE_ENTRY,
            actor_user_id=actor.id,
            entity_id=entry.id,
            details=f"Admin disabled {entry.kind} entry {entry.name!r}.",
        )
        self.db.commit()
        self.db.refresh(entry)
        return OpenEntryAdminRead.model_validate(entry)

    def list_entries_admin(
        self,
        *,
        kind: str | None = None,
        wilaya_code: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[OpenEntryAdminRead]:
        if kind is not None and kind not in ENTRY_KINDS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown entry kind: {kind!r}",
            )
        rows = self.entry_repo.list_admin(
            kind=kind, wilaya_code=wilaya_code, limit=limit, offset=offset
        )
        return [OpenEntryAdminRead.model_validate(r) for r in rows]

    def list_entries_patient(
        self,
        *,
        kind: str | None = None,
        wilaya_code: str | None = None,
        search: str | None = None,
        patient_latitude: float | None = None,
        patient_longitude: float | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> list[OpenEntryPatientRead]:
        """Open entries for patients. Same GPS-driven nearest-first
        contract as pharmacies; no coordinates leave the server."""
        if kind is not None and kind not in ENTRY_KINDS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown entry kind: {kind!r}",
            )
        if wilaya_code is not None and not is_valid_wilaya_code(wilaya_code):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown wilaya code: {wilaya_code!r}",
            )
        if (patient_latitude is None) != (patient_longitude is None):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="patient_latitude and patient_longitude must be sent together.",
            )
        rows = self.entry_repo.list_open(
            kind=kind,
            wilaya_code=wilaya_code,
            search=search,
            limit=limit,
            offset=offset,
        )

        def distance_of(row: OpenServiceEntry) -> float | None:
            if (
                patient_latitude is None
                or row.gps_latitude is None
                or row.gps_longitude is None
            ):
                return None
            return haversine_km(
                patient_latitude,
                patient_longitude,  # type: ignore[arg-type]
                row.gps_latitude,
                row.gps_longitude,
            )

        scored = [(distance_of(r), r) for r in rows]
        scored.sort(
            key=lambda t: (t[0] is None, t[0] if t[0] is not None else 0.0)
        )
        out: list[OpenEntryPatientRead] = []
        for dist, row in scored:
            out.append(
                OpenEntryPatientRead(
                    id=row.id,
                    kind=row.kind,
                    name=row.name,
                    phone=row.phone,
                    specialty=row.specialty,
                    clinic_name=row.clinic_name,
                    description=row.description,
                    address=row.address,
                    wilaya_code=row.wilaya_code,
                    distance_km=round(dist, 1) if dist is not None else None,
                    directions_url=build_directions_url(
                        gps_latitude=row.gps_latitude,
                        gps_longitude=row.gps_longitude,
                        address=row.address,
                    ),
                )
            )
        return out
