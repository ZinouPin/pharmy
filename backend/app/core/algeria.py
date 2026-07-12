"""Algeria administrative data.

Single source of truth for the country's wilayas (provinces) and the
grouping used by the wilaya multi-select on the patient/pharmacist forms.

Codes use the official numeric codes from the Journal Officiel; the user's
list spans 01-69, so we keep the same range to stay stable against future
administrative changes. Codes are stored as zero-padded 2-character strings
(e.g. ``"19"`` for Setif) to match the wire format we send through FormData.

The matching algorithm is **set intersection**:
  * A patient picks the wilayas he wants to diffuse his request to.
  * A pharmacist picks the wilayas he wants to receive requests from.
  * A request is visible to a pharmacist iff the two sets share at least
    one code.

This file is intentionally pure data + tiny helpers — no DB, no IO — so
the same list can be re-exported through the public ``/meta/wilayas``
endpoint and consumed by both the backend validation and the frontend
multiselect without duplication.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True, slots=True)
class Wilaya:
    """A single wilaya entry.

    ``code`` is the zero-padded 2-digit numeric string used as the wire
    format and as the DB-stored value. ``name_fr`` is the official French
    name; ``region`` is the numeric region group (1-7) used to cluster
    adjacent wilayas in the UI.
    """

    code: str
    name_fr: str
    region: int


# 69 wilayas. Codes 01-69 inclusive. Region groupings follow the
# conventional HCRS split (Haut-Commissariat à l'Aménagement du Territoire)
# with the new wilayas 49+ slotted alongside their parent.
WILAYAS: tuple[Wilaya, ...] = (
    Wilaya("01", "Adrar", 6),
    Wilaya("02", "Chlef", 2),
    Wilaya("03", "Laghouat", 5),
    Wilaya("04", "Oum El Bouaghi", 4),
    Wilaya("05", "Batna", 4),
    Wilaya("06", "Bejaia", 3),
    Wilaya("07", "Biskra", 5),
    Wilaya("08", "Bechar", 6),
    Wilaya("09", "Blida", 1),
    Wilaya("10", "Bouira", 3),
    Wilaya("11", "Tamanrasset", 6),
    Wilaya("12", "Tebessa", 4),
    Wilaya("13", "Tlemcen", 2),
    Wilaya("14", "Tiaret", 2),
    Wilaya("15", "Tizi Ouzou", 3),
    Wilaya("16", "Alger", 1),
    Wilaya("17", "Djelfa", 5),
    Wilaya("18", "Jijel", 3),
    Wilaya("19", "Setif", 3),
    Wilaya("20", "Saida", 2),
    Wilaya("21", "Skikda", 4),
    Wilaya("22", "Sidi Bel Abbes", 2),
    Wilaya("23", "Annaba", 4),
    Wilaya("24", "Guelma", 4),
    Wilaya("25", "Constantine", 4),
    Wilaya("26", "Medea", 1),
    Wilaya("27", "Mostaganem", 2),
    Wilaya("28", "M'Sila", 3),
    Wilaya("29", "Mascara", 2),
    Wilaya("30", "Ouargla", 6),
    Wilaya("31", "Oran", 2),
    Wilaya("32", "El Bayadh", 5),
    Wilaya("33", "Illizi", 6),
    Wilaya("34", "Bordj Bou Arreridj", 3),
    Wilaya("35", "Boumerdes", 1),
    Wilaya("36", "El Tarf", 4),
    Wilaya("37", "Tindouf", 6),
    Wilaya("38", "Tissemsilt", 1),
    Wilaya("39", "El Oued", 5),
    Wilaya("40", "Khenchela", 4),
    Wilaya("41", "Souk Ahras", 4),
    Wilaya("42", "Tipaza", 1),
    Wilaya("43", "Mila", 4),
    Wilaya("44", "Ain Defla", 1),
    Wilaya("45", "Naama", 2),
    Wilaya("46", "Ain Temouchent", 2),
    Wilaya("47", "Ghardaia", 5),
    Wilaya("48", "Relizane", 2),
    Wilaya("49", "El M'Ghair", 5),
    Wilaya("50", "El Meniaa", 6),
    Wilaya("51", "Ouled Djellal", 5),
    Wilaya("52", "Bordj Badji Mokhtar", 6),
    Wilaya("53", "Beni Abbes", 6),
    Wilaya("54", "In Salah", 6),
    Wilaya("55", "In Guezzam", 6),
    Wilaya("56", "Touggourt", 6),
    Wilaya("57", "Djanet", 6),
    Wilaya("58", "Al M'Ghair (Timimoun)", 6),
    Wilaya("59", "Aflou", 5),
    Wilaya("60", "Barika", 4),
    Wilaya("61", "El Kantara", 5),
    Wilaya("62", "Bir El Ater", 4),
    Wilaya("63", "El Aricha", 2),
    Wilaya("64", "Ksar Chellala", 2),
    Wilaya("65", "Ain Oussara", 5),
    Wilaya("66", "Messaad", 5),
    Wilaya("67", "Ksar El Boukhari", 1),
    Wilaya("68", "Bou Saada", 3),
    Wilaya("69", "El Abiodh Sidi Cheikh", 5),
)


_VALID_CODES: frozenset[str] = frozenset(w.code for w in WILAYAS)


def is_valid_wilaya_code(code: str) -> bool:
    """Return True if ``code`` is one of the canonical 2-digit codes."""
    return code in _VALID_CODES


def normalise_wilaya_codes(codes: list[str] | tuple[str, ...]) -> list[str]:
    """Validate, deduplicate, and order a list of wilaya codes.

    Returns a new list (input is not mutated) sorted by code so the
    canonical comma-separated form is stable for equality + caching.

    Raises ``ValueError`` if any code is unknown.
    """
    seen: set[str] = set()
    for raw in codes:
        if not isinstance(raw, str) or not is_valid_wilaya_code(raw):
            raise ValueError(f"Unknown wilaya code: {raw!r}")
        seen.add(raw)
    return sorted(seen)


def codes_to_csv(codes: list[str]) -> str:
    """Pack a list of canonical codes into the comma-separated form used
    in the DB. Returns an empty string for an empty list so SQL LIKE-based
    queries stay simple.

    The output is wrapped in leading + trailing commas (e.g. ``",19,06,"``)
    so the matching SQL can use the simple predicate
    ``LIKE '%,code,%'`` without off-by-one at the start/end of the string.
    """
    return "," + ",".join(normalise_wilaya_codes(codes)) + "," if codes else ""


def csv_to_codes(value: str | None) -> list[str]:
    """Inverse of :func:`codes_to_csv` — parse the DB form back to a list.

    Handles both the wrapped form ``",19,06,"`` and the bare form
    ``"19,06"`` so legacy rows (and any external seed) parse correctly.
    Empty / None returns ``[]`` so callers don't have to special-case
    legacy rows that pre-date the feature.
    """
    if not value:
        return []
    return [c for c in value.split(",") if c]


def has_intersection(a: list[str], b: list[str]) -> bool:
    """Return True if two wilaya sets share at least one code."""
    if not a or not b:
        return False
    return bool(set(a) & set(b))
