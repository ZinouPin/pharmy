"""add navigation_perk_granted to pharmacist_profiles

Revision ID: q6r7s8t9u0v1
Revises: p5q6r7s8t9u0
Create Date: 2026-07-17 14:55:00.000000

Navigation perk: a per-pharmacy boolean that, when True, lets the patient
auto-open Google Maps directions to the pharmacy's address when they accept
that pharmacy's YES response. The perk is OFF by default and must be
explicitly granted by an administrator via
``POST /admin/pharmacies/{id}/navigation-perk``.

Privacy boundary: the flag is exposed on the patient-facing ``PatientResponseItem``
DTO only for YES responses (mirroring the pharmacy-name/address gating), so a
NO response still hides both pharmacy identity AND perk state.

Mirrors the ``phone_perk_granted`` pattern from migration
``j9k0l1m2n3o4``.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "q6r7s8t9u0v1"
down_revision: str | None = "p5q6r7s8t9u0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "pharmacist_profiles",
        sa.Column(
            "navigation_perk_granted",
            sa.Boolean(),
            nullable=False,
            server_default=sa.false(),
        ),
    )


def downgrade() -> None:
    op.drop_column("pharmacist_profiles", "navigation_perk_granted")
