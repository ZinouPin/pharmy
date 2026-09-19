"""Schema-parity drift guard.

Asserts every ForeignKey in the SQLAlchemy models declares the SAME
``ondelete`` policy that the Alembic migrations establish. Production runs
against the Alembic-migrated schema; the test path uses
``Base.metadata.create_all`` (SQLite), so a drift between the model metadata
and the migrations means tests exercise a *different* schema than production —
which can hide cascade/SET NULL bugs (see AGENTS.md).

This test pins the policy map so any future model edit (or migration) that
drops or changes an ``ondelete`` value fails here loudly.
"""
from sqlalchemy import ForeignKey

from app.database.base import Base
import app.models  # noqa: F401  # ensure all models are registered on Base.metadata


def _all_foreign_keys() -> list[tuple[str, str, ForeignKey]]:
    """Yield (table, column, ForeignKey) for every FK in the model metadata."""
    out: list[tuple[str, str, ForeignKey]] = []
    for table in Base.metadata.sorted_tables:
        for col in table.columns:
            for fk in col.foreign_keys:
                out.append((table.name, col.name, fk))
    return out


# The authoritative policy map, as established by the Alembic migrations
# (notably b4c5d6e7f8a9_explicit_fk_on_delete_policies and g6e7f8a9b0c1).
# Keyed by (table, column) → ondelete.
EXPECTED_ONDELETE = {
    # CASCADE — owned content is removed with the parent.
    ("medication_requests", "patient_id"): "CASCADE",
    ("pharmacy_responses", "request_id"): "CASCADE",
    ("pharmacy_responses", "pharmacist_id"): "CASCADE",
    ("pharmacist_profiles", "user_id"): "CASCADE",
    ("notifications", "user_id"): "CASCADE",
    ("refresh_sessions", "user_id"): "CASCADE",
    ("push_subscriptions", "user_id"): "CASCADE",
    ("device_tokens", "user_id"): "CASCADE",
    ("exchanges", "creator_id"): "CASCADE",
    ("exchange_expirations", "exchange_id"): "CASCADE",
    ("exchange_lines", "exchange_id"): "CASCADE",
    ("exchange_offers", "exchange_id"): "CASCADE",
    ("exchange_offers", "creator_id"): "CASCADE",
    ("open_service_weekly_periods", "entry_id"): "CASCADE",
    ("open_service_schedule_exceptions", "entry_id"): "CASCADE",
    # SET NULL — preserve history when the referenced row is removed.
    ("medication_requests", "accepted_response_id"): "SET NULL",
    ("medication_requests", "fulfilled_by_response_id"): "SET NULL",
    ("login_attempts", "user_id"): "SET NULL",
    ("audit_logs", "actor_user_id"): "SET NULL",
    ("system_settings", "updated_by"): "SET NULL",
    ("medication_requests", "manual_review_locked_by"): "SET NULL",
    ("exchange_offers", "parent_offer_id"): "SET NULL",
}


def test_every_fk_declares_expected_ondelete():
    fks = _all_foreign_keys()
    assert fks, "no foreign keys found — model import likely broken"

    seen: set[tuple[str, str]] = set()
    mismatches: list[str] = []
    for table, column, fk in fks:
        key = (table, column)
        seen.add(key)
        if key not in EXPECTED_ONDELETE:
            mismatches.append(
                f"{table}.{column} → {fk.target_fullname}: NOT in the policy map "
                "(add it to EXPECTED_ONDELETE in this test)"
            )
            continue
        expected = EXPECTED_ONDELETE[key]
        actual = fk.ondelete
        if (actual or "").upper() != expected.upper():
            mismatches.append(
                f"{table}.{column} → {fk.target_fullname}: expected ondelete="
                f"{expected!r}, got {actual!r}"
            )

    # Catch any policy-map entry that no longer has a matching FK (stale map).
    missing = set(EXPECTED_ONDELETE) - seen
    for table, column in missing:
        mismatches.append(
            f"{table}.{column}: in EXPECTED_ONDELETE but no such FK exists on the model"
        )

    assert not mismatches, "FK ondelete drift:\n  " + "\n  ".join(mismatches)


def test_set_null_fks_are_nullable():
    """Postgres rejects ON DELETE SET NULL on a NOT NULL column. The models
    must mark every SET NULL FK nullable=True so create_all and the migrations
    agree and prod never hits a constraint violation."""
    set_null_cols = {
        (table, col) for (table, col), pol in EXPECTED_ONDELETE.items()
        if pol == "SET NULL"
    }
    problems: list[str] = []
    for table in Base.metadata.sorted_tables:
        for col in table.columns:
            if (table.name, col.name) in set_null_cols and not col.nullable:
                problems.append(f"{table.name}.{col.name} is SET NULL but nullable=False")
    assert not problems, "SET NULL FKs must be nullable:\n  " + "\n  ".join(problems)
