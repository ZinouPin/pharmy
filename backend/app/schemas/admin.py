import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, field_validator


def _split_csv_codes(v: object) -> list[str]:
    """Split a comma-separated wilaya code string into a list.

    Used as a ``mode='before'`` validator so the admin schemas can be
    built straight from the ORM row (whose column is a CSV String) and
    still expose a clean ``list[str]`` to the frontend.
    """
    if v is None or v == "":
        return []
    if isinstance(v, str):
        return [c for c in v.split(",") if c]
    if isinstance(v, list):
        return list(v)
    return []


class DashboardStats(BaseModel):
    total_users: int
    total_patients: int
    total_pharmacists: int
    pending_pharmacists: int
    active_requests: int
    fulfilled_requests: int


class PendingPharmacistRead(BaseModel):
    """Pending pharmacist with their profile info (joined)."""

    user_id: uuid.UUID
    name: str
    phone: str
    pharmacy_name: str
    pharmacy_address: str
    wilaya_codes: list[str] = []
    created_at: datetime

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _csv(cls, v: object) -> list[str]:
        return _split_csv_codes(v)

    model_config = ConfigDict(from_attributes=True)


class MessageResponse(BaseModel):
    message: str


class MaintenanceStatusRead(BaseModel):
    enabled: bool


class UserAdminRead(BaseModel):
    id: uuid.UUID
    name: str
    phone: str
    role: str
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UserAdminDetailRead(BaseModel):
    id: uuid.UUID
    name: str
    phone: str
    role: str
    status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PharmacyAdminRead(BaseModel):
    """Row shape for the /admin/pharmacies list.

    Joins pharmacist_profiles with users — name + phone identify the account,
    phone_perk_granted is the togglable privilege, status carries the
    approval lifecycle (pending/approved/rejected/suspended). ``wilaya_codes``
    is the list of wilayas the pharmacist wants to receive requests from;
    empty for legacy pre-feature rows (fail-closed).
    """
    user_id: uuid.UUID
    phone: str
    name: str
    pharmacy_name: str
    pharmacy_address: str
    wilaya_codes: list[str] = []
    status: str
    phone_perk_granted: bool
    created_at: datetime

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _csv(cls, v: object) -> list[str]:
        return _split_csv_codes(v)

    model_config = ConfigDict(from_attributes=True)


class PharmacyPerkResponse(BaseModel):
    """Response envelope for the grant/revoke phone-perk endpoints.

    Carries the resulting state plus the operator-facing message so the admin
    UI can confirm without a follow-up GET.
    """
    user_id: uuid.UUID
    phone_perk_granted: bool
    message: str
