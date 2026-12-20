"""Open Services directory: patient listings + admin entry management.

Pharmacy effective-OPEN (all required):
  approved account + manual ``is_open`` + ``last_seen_at`` within
  ``PRESENCE_THRESHOLD_SECONDS`` (+ wilaya match at query time).
  Pharmacies NEVER use the schedule engine below.

Directory entries (dentist/doctor/clinic) are admin-curated:
  ``is_active`` + ``is_open`` (= admin ACTIVATION, fail-closed) +
  weekly schedule + date exceptions. Effective patient OPEN =
  activated + within Algiers-wall-clock hours + no exception/closure
  for today. Activated-but-outside-hours rows surface as CLOSED with
  the next actual opening; deactivated rows stay hidden.

Dual-location rule everywhere: the patient sees the visible address;
admin GPS drives distance sorting + directions and is never exposed
(no coordinates, no internal IDs on the patient wire — only the row
UUID for entries, which React needs as a list key, same as request
UUIDs elsewhere). Schedule state travels as wall-clock ``HH:MM``
strings only.
"""
from __future__ import annotations

import math
import uuid
from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.core.algeria import is_valid_wilaya_code
from app.core.timeutil import utcnow
from app.models.open_service_entry import OpenServiceEntry
from app.models.open_service_schedule import (
    OpenServiceScheduleException,
    OpenServiceWeeklyPeriod,
)
from app.models.user import User
from app.repositories.open_service_entry_repository import (
    OpenServiceEntryRepository,
)
from app.repositories.open_service_schedule_repository import (
    OpenServiceScheduleRepository,
)
from app.repositories.pharmacist_profile_repository import (
    PharmacistProfileRepository,
)
from app.schemas.open_services import (
    ENTRY_KINDS,
    SCHEDULE_EXCEPTION_REASONS,
    OpenEntryAdminRead,
    OpenEntryCreate,
    OpenEntryPatientRead,
    OpenEntryUpdate,
    OpenPharmacyRead,
    PatientScheduleRead,
    ScheduleExceptionCreate,
    ScheduleExceptionRead,
    WeeklyPeriodRead,
    WeeklyScheduleRead,
    WeeklyScheduleUpdate,
)
from app.services.audit_log_service import AuditLogService
from app.services.open_service_schedule import (
    WeeklyPeriod,
    algiers_now,
    evaluate_schedule,
    validate_weekly_periods,
)
from app.services.presence_service import is_fresh

ENTITY_OPEN_SERVICE_ENTRY = "open_service_entry"

EARTH_RADIUS_KM = 6371.0


def _hhmm(t) -> str:
    """Wall-clock ``HH:MM`` for the patient/admin wire."""
    return f"{t.hour:02d}:{t.minute:02d}"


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
        self.schedule_repo = OpenServiceScheduleRepository(db)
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

    def _schedule_maps(
        self, entry_ids: list[uuid.UUID], *, now
    ) -> tuple[
        dict[uuid.UUID, list[WeeklyPeriod]], dict[uuid.UUID, dict]
    ]:
        """Batched schedule inputs for a page of entries: TWO queries
        total (periods + upcoming exceptions) regardless of page size —
        the same batched pattern as ``_batch_response_counts_for``."""
        period_rows = self.schedule_repo.periods_for_entries(entry_ids)
        periods: dict[uuid.UUID, list[WeeklyPeriod]] = {}
        for eid, prows in period_rows.items():
            periods[eid] = [
                WeeklyPeriod(
                    weekday=r.weekday, opens=r.opens, closes=r.closes
                )
                for r in prows
            ]
        exceptions = self.schedule_repo.exceptions_for_entries(
            entry_ids, since=now.date()
        )
        return periods, exceptions

    @staticmethod
    def _schedule_fields(
        *,
        activated: bool,
        periods: list[WeeklyPeriod],
        exceptions: dict,
        now,
    ) -> dict:
        """Evaluate one entry and shape the patient wire fields."""
        from datetime import timedelta

        st = evaluate_schedule(
            activated=activated,
            periods=periods,
            exception_dates=exceptions,
            now=now,
        )
        today = now.date()
        fields: dict = {
            "is_currently_open": st.is_open,
            "closes_at": _hhmm(st.closes_at) if st.closes_at else None,
            "closes_soon": st.closes_soon,
            "next_opening_time": (
                _hhmm(st.next_opening_time) if st.next_opening_time else None
            ),
            "next_opening_weekday": (
                st.next_opening_date.weekday()
                if st.next_opening_date
                else None
            ),
            "next_opening_today": st.next_opening_date == today
            if st.next_opening_date
            else False,
            "next_opening_tomorrow": st.next_opening_date
            == today + timedelta(days=1)
            if st.next_opening_date
            else False,
            "closure_reason": st.closure_reason,
        }
        return fields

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
        contract as pharmacies; no coordinates leave the server.

        Schedule state is evaluated once per request (single Algiers
        ``now`` for every row) and attached to each DTO. Sorting is
        unchanged — schedule state never replaces geographic order."""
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

        now = algiers_now()
        periods_map, exceptions_map = self._schedule_maps(
            [r.id for r in rows], now=now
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
                    **self._schedule_fields(
                        activated=bool(row.is_active and row.is_open),
                        periods=periods_map.get(row.id, []),
                        exceptions=exceptions_map.get(row.id, {}),
                        now=now,
                    ),
                )
            )
        return out

    def get_entry_schedule_patient(
        self, entry_id: str
    ) -> PatientScheduleRead:
        """Public weekly hours for the "View hours" expander. Deactivated
        rows 404 (same existence-hiding as the pharmacist image scope) —
        the patient list never links them here."""
        entry = self._entry_or_404(entry_id)
        if not (entry.is_active and entry.is_open):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Entry not found.",
            )
        rows = self.schedule_repo.periods_for_entries([entry.id]).get(
            entry.id, []
        )
        return PatientScheduleRead(
            periods=[
                WeeklyPeriodRead(
                    weekday=r.weekday,
                    opens=_hhmm(r.opens),
                    closes=_hhmm(r.closes),
                )
                for r in rows
            ]
        )

    # ------------------------------------------------- admin scheduling

    def get_schedule_admin(self, entry_id: str) -> WeeklyScheduleRead:
        """Full week + all exception rows for the admin editor."""
        from app.schemas.open_services import ScheduleExceptionRead as SERead

        entry = self._entry_or_404(entry_id)
        periods = self.schedule_repo.periods_for_entries([entry.id]).get(
            entry.id, []
        )
        exceptions = self.schedule_repo.exceptions_for_entry(entry.id)
        return WeeklyScheduleRead(
            periods=[
                WeeklyPeriodRead(
                    weekday=r.weekday,
                    opens=_hhmm(r.opens),
                    closes=_hhmm(r.closes),
                )
                for r in periods
            ],
            exceptions=[
                SERead.model_validate(e) for e in exceptions
            ],
        )

    @staticmethod
    def _parse_periods(payload: WeeklyScheduleUpdate) -> list[WeeklyPeriod]:
        """Parse + semantically validate a full-week payload. Raises
        422 on the first problem (shape errors are caught by Pydantic
        before this runs)."""
        parsed: list[WeeklyPeriod] = []
        for p in payload.periods:
            o_h, o_m = map(int, p.opens.split(":"))
            c_h, c_m = map(int, p.closes.split(":"))
            from datetime import time as time_cls

            parsed.append(
                WeeklyPeriod(
                    weekday=p.weekday,
                    opens=time_cls(o_h, o_m),
                    closes=time_cls(c_h, c_m),
                )
            )
        try:
            return validate_weekly_periods(parsed)
        except ValueError as e:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=str(e),
            )

    def replace_schedule(
        self, entry_id: str, payload: WeeklyScheduleUpdate, *, actor: User
    ) -> WeeklyScheduleRead:
        """Full-week replace (the editor always saves the complete week).
        Validated all-or-nothing BEFORE any write; the activation flag is
        never touched by schedule saves."""
        entry = self._entry_or_404(entry_id)
        validated = self._parse_periods(payload)
        rows = [
            OpenServiceWeeklyPeriod(
                entry_id=entry.id,
                weekday=p.weekday,
                opens=p.opens,
                closes=p.closes,
            )
            for p in validated
        ]
        self.schedule_repo.replace_periods(entry.id, rows)
        entry.updated_at = utcnow()
        self.entry_repo.flush()
        self.audit.log_action(
            action="open_service_schedule_updated",
            entity_type=ENTITY_OPEN_SERVICE_ENTRY,
            actor_user_id=actor.id,
            entity_id=entry.id,
            details=(
                f"Admin saved weekly schedule for {entry.kind} entry "
                f"{entry.name!r} ({len(rows)} periods)."
            ),
        )
        self.db.commit()
        return self.get_schedule_admin(entry_id)

    def add_exception(
        self, entry_id: str, payload: ScheduleExceptionCreate, *, actor: User
    ) -> ScheduleExceptionRead:
        """Close one date (holiday or temporary closure). The weekly rows
        are untouched, so the closure expires by date on its own."""
        from app.schemas.open_services import ScheduleExceptionRead as SERead

        entry = self._entry_or_404(entry_id)
        if payload.reason not in SCHEDULE_EXCEPTION_REASONS:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=f"Unknown exception reason: {payload.reason!r}",
            )
        if payload.date < algiers_now().date():
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Exception date must be today or in the future.",
            )
        exc = OpenServiceScheduleException(
            entry_id=entry.id, date=payload.date, reason=payload.reason
        )
        try:
            self.schedule_repo.add_exception(exc)
        except IntegrityError:
            self.db.rollback()
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An exception already exists for this date.",
            )
        entry.updated_at = utcnow()
        self.entry_repo.flush()
        self.audit.log_action(
            action="open_service_schedule_exception_added",
            entity_type=ENTITY_OPEN_SERVICE_ENTRY,
            actor_user_id=actor.id,
            entity_id=entry.id,
            details=(
                f"Admin closed {entry.kind} entry {entry.name!r} on "
                f"{payload.date.isoformat()} ({payload.reason})."
            ),
        )
        self.db.commit()
        self.db.refresh(exc)
        return SERead.model_validate(exc)

    def delete_exception(
        self, entry_id: str, exception_id: str, *, actor: User
    ) -> ScheduleExceptionRead:
        """Remove a closed-date override (schedule resumes). Scoped to
        the entry: another entry's id never deletes (404, no reveal)."""
        from app.schemas.open_services import ScheduleExceptionRead as SERead

        entry = self._entry_or_404(entry_id)
        try:
            uid = uuid.UUID(str(exception_id))
        except (ValueError, AttributeError):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Exception not found.",
            )
        exc = self.schedule_repo.get_exception(uid)
        if exc is None or exc.entry_id != entry.id:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Exception not found.",
            )
        # Capture display values BEFORE the delete flush (attribute
        # access on a deleted row can raise ObjectDeletedError).
        out = SERead.model_validate(exc)
        closed_iso = exc.date.isoformat()
        self.schedule_repo.delete_exception(exc)
        entry.updated_at = utcnow()
        self.entry_repo.flush()
        self.audit.log_action(
            action="open_service_schedule_exception_removed",
            entity_type=ENTITY_OPEN_SERVICE_ENTRY,
            actor_user_id=actor.id,
            entity_id=entry.id,
            details=(
                f"Admin reopened {entry.kind} entry {entry.name!r} on "
                f"{closed_iso}."
            ),
        )
        self.db.commit()
        return out
