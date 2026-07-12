"""add phone column to users and phone_perk_granted to pharmacist_profiles

Revision ID: j9k0l1m2n3o4
Revises: i8j9k0l1m2n3
Create Date: 2026-07-03 19:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "j9k0l1m2n3o4"
down_revision: str | None = "i8j9k0l1m2n3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Phone-disclosure perk feature:
    #  - users.phone: nullable, populated per-patient on demand by a future
    #    patient settings surface (out of scope for this migration). NULL for
    #    pharmacist/admin accounts and for pre-feature patient rows.
    #  - pharmacist_profiles.phone_perk_granted: NOT NULL with a False default
    #    matching the existing with_chifa pattern. Stays False on approval —
    #    admin must opt in.
    op.add_column(
        "users",
        sa.Column("phone", sa.String(length=32), nullable=True),
    )
    op.add_column(
        "pharmacist_profiles",
        sa.Column(
            "phone_perk_granted",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("pharmacist_profiles", "phone_perk_granted")
    op.drop_column("users", "phone")