import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict


class PharmacyResponseCreate(BaseModel):
    response_status: Literal["YES", "NO"]


class PharmacyResponseRead(BaseModel):
    id: uuid.UUID
    request_id: uuid.UUID
    response_status: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class PatientResponseItem(BaseModel):
    """Patient-facing response item.

    Pharmacy identity (name + address) is ONLY populated for YES responses,
    because the patient needs to know which pharmacy to visit. NO responses
    (pharmacy does not have the medication) are anonymised: the patient
    learns only that *some* pharmacy couldn't fulfil, not which one. The
    fields are kept on the schema with `None` values for NO responses so
    the wire shape is stable; the frontend gates its reveal on
    ``response_status == "YES"``. Pharmacist user-level identity (id,
    phone) remains hidden on every row.

    The ``navigation_perk_granted`` flag is exposed ONLY for YES responses
    (gated the same way as pharmacy_name/address) so the patient sees a
    directions icon only when the pharmacy has agreed to be visible AND
    has opted in. A NO response carries the flag as ``None`` — the patient
    learns neither the pharmacy identity nor its perk state.
    """

    id: uuid.UUID
    response_status: str
    created_at: datetime
    pharmacy_name: str | None = None
    pharmacy_address: str | None = None
    navigation_perk_granted: bool | None = None

    model_config = ConfigDict(from_attributes=True)


class PatientRequestResponses(BaseModel):
    request_id: uuid.UUID
    responses: list[PatientResponseItem]


class AcceptResponseResult(BaseModel):
    """Result of a patient accepting a pharmacy response."""

    request_id: uuid.UUID
    response_id: uuid.UUID
    status: str
