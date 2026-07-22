"""Profile read/update schemas for the patient and pharmacist self-service
"wilaya preference" feature.

These cover the wilaya-related fields AND the pharmacist's
``pharmacy_address`` (self-service edit), scoped to the current user via
the ``/me/patient-profile`` and ``/me/pharmacist-profile`` endpoints.
Identity (name/phone/status) still flows through the existing auth
bootstrap; we deliberately keep profile management minimal here.

Validation of the wilaya codes themselves happens at the router/service
layer via the shared helpers in ``app.core.algeria``
(:func:`is_valid_wilaya_code`, :func:`normalise_wilaya_codes`) so there
is exactly one source of truth for "what is a valid wilaya code".
"""
from pydantic import BaseModel, ConfigDict, Field, field_validator

# Mirror the pharmacist registration bounds for the address. The same
# `String(300) NOT NULL` column has been on the model since the initial
# schema (`f7133f459bc1`); these are the only constraints.
PHARMACY_ADDRESS_MIN = 1
PHARMACY_ADDRESS_MAX = 300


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
    """The pharmacist's targeted wilayas + pharmacy address (self-editable
    surface for the profile page)."""

    model_config = ConfigDict(from_attributes=True)

    # Built from the ORM ``wilaya_codes`` CSV column; the ``mode='before'``
    # validator turns the raw string into ``list[str]``.
    wilaya_codes: list[str] = []

    # Built straight from ``pharmacist_profiles.pharmacy_address`` (a
    # String(300) NOT NULL since the initial migration). Exposed here so
    # the frontend can pre-populate the profile-page Textarea on mount.
    pharmacy_address: str = ""

    @field_validator("wilaya_codes", mode="before")
    @classmethod
    def _split_csv(cls, v: object) -> list[str]:
        return _split_csv_codes(v)


class PharmacistProfileUpdate(BaseModel):
    """Replacement set of targeted wilayas + new pharmacy address for a
    pharmacist.

    PUT = full state. Both fields are required: an empty ``wilaya_codes``
    list is rejected at the router (≥1 required), and a missing / blank
    ``pharmacy_address`` is rejected by the field's own bounds
    (``.min(1)`` after stripping, `.max(300)`).
    """

    wilaya_codes: list[str]
    pharmacy_address: str = Field(
        ...,
        min_length=PHARMACY_ADDRESS_MIN,
        max_length=PHARMACY_ADDRESS_MAX,
        description=(
            "The pharmacy's street address (multi-line). Same bound as the"
            " registration form."
        ),
    )

    @field_validator("pharmacy_address", mode="before")
    @classmethod
    def _strip(cls, v: object) -> object:
        """Trim leading/trailing whitespace before length validation so a
        single stray space doesn't push a 300-char address over the cap
        and a whitespace-only address is rejected at the router layer.
        """
        if isinstance(v, str):
            return v.strip()
        return v
