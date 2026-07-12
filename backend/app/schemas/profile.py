"""Profile read/update schemas for the patient and pharmacist self-service
"wilaya preference" feature.

These cover ONLY the wilaya-related fields, scoped to the current user
via the ``/me/patient-profile`` and ``/me/pharmacist-profile`` endpoints.
Identity (name/phone/status) still flows through the existing auth
bootstrap; we deliberately keep profile management minimal here.

Validation of the wilaya codes themselves happens at the router/service
layer via the shared helpers in ``app.core.algeria``
(:func:`is_valid_wilaya_code`, :func:`normalise_wilaya_codes`) so there
is exactly one source of truth for "what is a valid wilaya code".
"""
from pydantic import BaseModel, ConfigDict, field_validator


def _split_csv_codes(v: object) -> list[str]:
    """Split a comma-separated wilaya code string into a list.

    Mirrors the admin schema's ``mode='before'`` validator so these
    schemas can be built straight from the ORM row (whose
    ``pharmacist_profiles.wilaya_codes`` column is a CSV String) and
    still expose a clean ``list[str]`` to the frontend.
    """
    if v is None or v == "":
        return []
    if isinstance(v, str):
        return [c for c in v.split(",") if c]
    if isinstance(v, list):
        return list(v)
    return []


class PatientProfileRead(BaseModel):
    """The patient's saved default wilaya, or ``None`` if unset."""

    model_config = ConfigDict(from_attributes=True)

    default_wilaya_code: str | None = None


class PatientProfileUpdate(BaseModel):
    """Partial update for the patient's default wilaya.

    ``None`` (the default when the field is omitted or explicitly null)
    clears the preference, restoring the "no default" behaviour.
    """

    default_wilaya_code: str | None = None


class PharmacistProfileRead(BaseModel):
    """The pharmacist's targeted wilayas as a clean list (CSV-split)."""

    model_config = ConfigDict(from_attributes=True)

    # Built from the ORM ``wilaya_codes`` CSV column; the ``mode='before'``
    # validator turns the raw string into ``list[str]``.
    wilaya_codes: list[str] = []

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> list[str]:
        return _split_csv_codes(v)


class PharmacistProfileUpdate(BaseModel):
    """Replacement set of targeted wilayas for a pharmacist."""

    wilaya_codes: list[str]
