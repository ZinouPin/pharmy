"""explicit fk on delete policies

Revision ID: b4c5d6e7f8a9
Revises: a3b4c5d6e7f8
Create Date: 2026-06-22 01:00:00.000000

Phase 14 (O11) — makes every foreign key's ON DELETE behavior explicit instead
of relying on the Postgres default (RESTRICT). Policies:

  CASCADE (delete the owned content with the owner):
    medication_requests.patient_id          -> users.id
    pharmacy_responses.pharmacist_id        -> users.id
    pharmacy_responses.request_id           -> medication_requests.id
    pharmacist_profiles.user_id             -> users.id
    notifications.user_id                   -> users.id

  SET NULL (preserve the historical record; drop the link):
    medication_requests.accepted_response_id -> pharmacy_responses.id
    login_attempts.user_id                  -> users.id
    audit_logs.actor_user_id                -> users.id
    system_settings.updated_by              -> users.id

Rationale: RESTRICT (the prior implicit default) made user deletion impossible
because audit logs / login attempts referenced the user. SET NULL on those
preserves the audit trail while allowing administrative deletion. CASCADE on
user-owned content (requests, responses, profile, notifications) matches the
product semantics: a deleted user's content is meaningless and should not
orphan the schema.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'b4c5d6e7f8a9'
down_revision: Union[str, Sequence[str], None] = 'a3b4c5d6e7f8'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


# Each tuple: (table, constraint_name_to_drop, column, ref_table, ref_column,
#              ondelete_policy)
_POLICIES = [
    # CASCADE — owned content
    ("medication_requests", "medication_requests_patient_id_fkey",
     "patient_id", "users", "id", "CASCADE"),
    ("pharmacy_responses", "pharmacy_responses_pharmacist_id_fkey",
     "pharmacist_id", "users", "id", "CASCADE"),
    ("pharmacy_responses", "pharmacy_responses_request_id_fkey",
     "request_id", "medication_requests", "id", "CASCADE"),
    ("pharmacist_profiles", "pharmacist_profiles_user_id_fkey",
     "user_id", "users", "id", "CASCADE"),
    ("notifications", "notifications_user_id_fkey",
     "user_id", "users", "id", "CASCADE"),
    # SET NULL — preserve history
    ("medication_requests", "fk_med_req_accepted_response",
     "accepted_response_id", "pharmacy_responses", "id", "SET NULL"),
    ("login_attempts", "login_attempts_user_id_fkey",
     "user_id", "users", "id", "SET NULL"),
    ("audit_logs", "audit_logs_actor_user_id_fkey",
     "actor_user_id", "users", "id", "SET NULL"),
    ("system_settings", "system_settings_updated_by_fkey",
     "updated_by", "users", "id", "SET NULL"),
]


def upgrade() -> None:
    """Recreate each FK with its explicit ON DELETE policy."""
    for table, name, col, ref_table, ref_col, policy in _POLICIES:
        op.drop_constraint(name, table, type_="foreignkey")
        op.create_foreign_key(
            name, table, ref_table, [col], [ref_col], ondelete=policy,
        )


def downgrade() -> None:
    """Restore the implicit-default (no ondelete) FKs.

    Order is the reverse of upgrade and each FK is recreated WITHOUT ondelete,
    matching the pre-Phase-14 schema (RESTRICT default).
    """
    for table, name, col, ref_table, ref_col, _policy in reversed(_POLICIES):
        op.drop_constraint(name, table, type_="foreignkey")
        op.create_foreign_key(name, table, ref_table, [col], [ref_col])
