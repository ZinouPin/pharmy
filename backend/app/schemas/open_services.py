"""Wire types for the Open Services directory feature.

Patient DTOs expose ONLY what patients need (name, phone, visible
address, specialty/clinic/description, availability, distance, and —
for dentist/doctor/clinic entries — the evaluated schedule state as
wall-clock ``HH:MM`` strings). GPS coordinates, internal IDs beyond
the row UUID, and admin metadata are never on the patient wire —
enforced here by omission.
"""
import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.core.algeria import is_valid_wilaya_code

EntryKind = Literal["dentist", "doctor", "clinic"]
ENTRY_KINDS: frozenset[str] = frozenset({"dentist", "doctor", "clinic"})

ScheduleExceptionReason = Literal["holiday", "closure"]
SCHEDULE_EXCEPTION_REASONS: frozenset[str] = frozenset({"holiday", "closure"})

#: Strict 24h wall-clock ``HH:MM`` (Africa/Algiers). Seconds are never
#: accepted — periods are minute-granular by design.
TIME_HHMM_PATTERN = r"^([01]\d|2[0-3]):[0-5]\d$"

ENTRY_NAME_MAX = 200
ENTRY_PHONE_MIN = 7
ENTRY_PHONE_MAX = 32
ENTRY_SPECIALTY_MAX = 200
ENTRY_CLINIC_NAME_MAX = 200
ENTRY_DESCRIPTION_MAX = 2000
ENTRY_ADDRESS_MIN = 1
ENTRY_ADDRESS_MAX = 300


def _non_empty_or_none(v: object) -> object:
    """Collapse blank optional strings to None so the DB never stores
    whitespace-only values."""
    if isinstance(v, str) and not v.strip():
        return None
    return v


class OpenStatusUpdate(BaseModel):
    """Pharmacist self-service manual open flag (PUT /me/open-status)."""

    is_open: bool


class PresenceHeartbeatResponse(BaseModel):
    """Echo of the recorded heartbeat so the client can confirm."""

    is_open: bool
    last_seen_at: datetime


class OpenStatusRead(BaseModel):
    """Pharmacist manual open flag (self-service read/write surface)."""

    model_config = ConfigDict(from_attributes=True)

    is_open: bool


class OpenPharmacyRead(BaseModel):
    """One effectively-open pharmacy for the patient directory.

    No GPS, no user/profile IDs — name/phone/visible-address plus the
    precomputed ``distance_km`` (None when the patient withheld
    location or the pharmacy has no GPS) and a ready-to-open
    ``directions_url`` (GPS-based when available, address fallback
    otherwise; raw coordinates are never rendered as text).
    """

    model_config = ConfigDict(from_attributes=True)

    pharmacy_name: str
    phone: str | None = None
    pharmacy_address: str
    distance_km: float | None = None
    directions_url: str | None = None


class OpenEntryPatientRead(BaseModel):
    """One open directory entry (dentist/doctor/clinic) for patients.

    Schedule fields are the evaluated state (Africa/Algiers
    wall-clock ``HH:MM`` strings) — never raw period rows, never GPS.
    ``is_currently_open`` is effective OPEN (activated + within hours
    + no exception/closure). Deactivated rows are hidden, never sent.
    """

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    name: str
    phone: str
    specialty: str | None = None
    clinic_name: str | None = None
    description: str | None = None
    address: str
    wilaya_code: str
    distance_km: float | None = None
    directions_url: str | None = None
    is_currently_open: bool = False
    closes_at: str | None = None
    closes_soon: bool = False
    next_opening_time: str | None = None
    next_opening_weekday: int | None = None  # 0=Monday … 6=Sunday
    next_opening_today: bool = False
    next_opening_tomorrow: bool = False
    # 'holiday' | 'closure' when closed by a schedule exception, else None.
    closure_reason: str | None = None


class OpenEntryAdminRead(BaseModel):
    """Full entry row for the admin console (GPS + flags included)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    kind: str
    name: str
    phone: str
    specialty: str | None = None
    clinic_name: str | None = None
    description: str | None = None
    address: str
    gps_latitude: float | None = None
    gps_longitude: float | None = None
    wilaya_code: str
    is_open: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime


class OpenEntryCreate(BaseModel):
    """Admin-created entry. GPS optional (NULL = no GPS); address required."""

    kind: EntryKind
    name: str = Field(..., min_length=1, max_length=ENTRY_NAME_MAX)
    phone: str = Field(..., min_length=ENTRY_PHONE_MIN, max_length=ENTRY_PHONE_MAX)
    specialty: str | None = Field(default=None, max_length=ENTRY_SPECIALTY_MAX)
    clinic_name: str | None = Field(default=None, max_length=ENTRY_CLINIC_NAME_MAX)
    description: str | None = Field(default=None, max_length=ENTRY_DESCRIPTION_MAX)
    address: str = Field(
        ..., min_length=ENTRY_ADDRESS_MIN, max_length=ENTRY_ADDRESS_MAX
    )
    gps_latitude: float | None = Field(default=None, ge=-90, le=90)
    gps_longitude: float | None = Field(default=None, ge=-180, le=180)
    wilaya_code: str = Field(..., min_length=2, max_length=2)
    is_open: bool = False

    @field_validator("specialty", "clinic_name", "description", mode="before")
    @classmethod
    def _empty_to_none(cls, v: object) -> object:
        return _non_empty_or_none(v)

    @field_validator("name", "address", mode="before")
    @classmethod
    def _strip(cls, v: object) -> object:
        if isinstance(v, str):
            return v.strip()
        return v

    @field_validator("wilaya_code")
    @classmethod
    def _valid_wilaya(cls, v: str) -> str:
        if not is_valid_wilaya_code(v):
            raise ValueError(f"Unknown wilaya code: {v!r}")
        return v


class OpenEntryUpdate(BaseModel):
    """Admin partial update. Address and GPS are independent: sending one
    never touches the other (absent fields are left alone)."""

    name: str | None = Field(default=None, min_length=1, max_length=ENTRY_NAME_MAX)
    phone: str | None = Field(
        default=None, min_length=ENTRY_PHONE_MIN, max_length=ENTRY_PHONE_MAX
    )
    specialty: str | None = Field(default=None, max_length=ENTRY_SPECIALTY_MAX)
    clinic_name: str | None = Field(default=None, max_length=ENTRY_CLINIC_NAME_MAX)
    description: str | None = Field(default=None, max_length=ENTRY_DESCRIPTION_MAX)
    address: str | None = Field(
        default=None, min_length=ENTRY_ADDRESS_MIN, max_length=ENTRY_ADDRESS_MAX
    )
    gps_latitude: float | None = Field(default=None, ge=-90, le=90)
    gps_longitude: float | None = Field(default=None, ge=-180, le=180)
    wilaya_code: str | None = Field(default=None, min_length=2, max_length=2)
    is_open: bool | None = None
    is_active: bool | None = None

    @field_validator("specialty", "clinic_name", "description", mode="before")
    @classmethod
    def _empty_to_none(cls, v: object) -> object:
        return _non_empty_or_none(v)

    @field_validator("name", "address", mode="before")
    @classmethod
    def _strip(cls, v: object) -> object:
        if isinstance(v, str):
            stripped = v.strip()
            # An explicitly-blank name/address clears nothing and fails the
            # min_length check below; collapse to None so partial updates
            # can't blank a required field by accident.
            return stripped or None
        return v

    @field_validator("wilaya_code")
    @classmethod
    def _valid_wilaya(cls, v: str | None) -> str | None:
        if v is not None and not is_valid_wilaya_code(v):
            raise ValueError(f"Unknown wilaya code: {v!r}")
        return v


class WeeklyPeriodIn(BaseModel):
    """One opening interval for the schedule editor. Shape is validated
    here (weekday range, strict ``HH:MM``); semantics (overlaps,
    per-day cap, zero-length) are validated by the schedule engine."""

    weekday: int = Field(..., ge=0, le=6)
    opens: str = Field(..., pattern=TIME_HHMM_PATTERN)
    closes: str = Field(..., pattern=TIME_HHMM_PATTERN)


class WeeklyScheduleUpdate(BaseModel):
    """Full-week replacement (the editor always saves the complete week)."""

    periods: list[WeeklyPeriodIn] = Field(default_factory=list)


class WeeklyPeriodRead(BaseModel):
    """One interval as stored (wall-clock Africa/Algiers ``HH:MM``)."""

    model_config = ConfigDict(from_attributes=True)

    weekday: int
    opens: str
    closes: str


class ScheduleExceptionCreate(BaseModel):
    """Close one Algiers calendar date (holiday or temporary closure).
    Past dates are rejected — exceptions only close today or the future."""

    date: date
    reason: ScheduleExceptionReason


class ScheduleExceptionRead(BaseModel):
    """One closed date (row presence = closed all day)."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    date: date
    reason: str


class WeeklyScheduleRead(BaseModel):
    """Admin schedule view: the full week + all exception rows."""

    periods: list[WeeklyPeriodRead] = Field(default_factory=list)
    exceptions: list[ScheduleExceptionRead] = Field(default_factory=list)


class PatientScheduleRead(BaseModel):
    """Public weekly hours for the "View hours" expander (no exceptions,
    no admin metadata — the status badge already reflects those)."""

    periods: list[WeeklyPeriodRead] = Field(default_factory=list)
