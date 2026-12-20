"""add prescription_mode column to medication_requests

Revision ID: l1m2n3o4p5q6
Revises: 7a8b9c0d1e2f
Create Date: 2026-07-07 18:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "l1m2n3o4p5q6"
down_revision: str | None = "7a8b9c0d1e2f"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Nullable, no default. Legacy pre-feature rows stay NULL and the
    # frontend falls back to the description-presence heuristic to decide
    # "full prescription" vs "medication specified". New rows written by
    # the patient form set this explicitly to "full" or "specific".
    op.add_column(
        "medication_requests",
        sa.Column("prescription_mode", sa.String(length=16), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("medication_requests", "prescription_mode")
