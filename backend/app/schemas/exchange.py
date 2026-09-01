import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, field_validator


class ExchangeExpirationCreate(BaseModel):
    quantity: int
    expiration_date: datetime


class ExchangeExpirationRead(BaseModel):
    id: uuid.UUID
    quantity: int
    expiration_date: datetime

    model_config = ConfigDict(from_attributes=True)


class ExchangeCreate(BaseModel):
    intent: str  # GIVE or NEED
    medication_code: str | None = None
    medication_name: str | None = None
    quantity: int
    price_per_box: float | None = None
    total_price: float | None = None
    valid_until: datetime
    description: str | None = None
    wilaya_codes: list[str] | None = None
    expirations: list[ExchangeExpirationCreate] | None = None

    @field_validator("intent")
    @classmethod
    def validate_intent(cls, v):
        if v not in ("GIVE", "NEED"):
            raise ValueError("intent must be GIVE or NEED")
        return v


class ExchangeRead(BaseModel):
    id: uuid.UUID
    creator_id: uuid.UUID
    intent: str
    medication_code: str | None
    medication_name: str
    medication_dci: str | None
    quantity: int
    price_per_box: float | None
    total_price: float | None
    wilaya_codes: list[str]
    valid_until: datetime
    status: str
    description: str | None
    expirations: list[ExchangeExpirationRead] = []
    pharmacy_name: str | None = None
    pharmacy_address: str | None = None
    wilaya_display: str | None = None
    created_at: datetime
    updated_at: datetime
    offers_count: int = 0

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def split_csv(cls, v):
        if v is None or v == "":
            return []
        if isinstance(v, str):
            return [c for c in v.split(",") if c]
        if isinstance(v, list):
            return list(v)
        return []

    model_config = ConfigDict(from_attributes=True)


class ExchangeListResponse(BaseModel):
    items: list[ExchangeRead]
    total: int
    limit: int
    offset: int


class ExchangeOfferCreate(BaseModel):
    quantity: int | None = None
    price_per_box: float | None = None
    total_price: float | None = None
    medication_code: str | None = None
    medication_name: str | None = None
    message: str | None = None
    valid_until: datetime | None = None
    parent_offer_id: str | None = None


class ExchangeOfferRead(BaseModel):
    id: uuid.UUID
    exchange_id: uuid.UUID
    creator_id: uuid.UUID
    parent_offer_id: uuid.UUID | None
    medication_code: str | None
    medication_name: str | None
    quantity: int | None
    price_per_box: float | None
    total_price: float | None
    message: str | None
    valid_until: datetime | None
    status: str
    pharmacy_name: str | None = None
    pharmacy_address: str | None = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MedicationRead(BaseModel):
    code: str
    name: str
    dci: str
    form: str
    dosage: str
