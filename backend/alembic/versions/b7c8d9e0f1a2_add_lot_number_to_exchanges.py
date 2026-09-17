"""add lot_number to exchanges

Revision ID: b7c8d9e0f1a2
Revises: y3z4a5b6c7d8
Create Date: 2026-09-18 00:00:00.000000

Optional manufacturer batch/lot identifier for offered stock, typed by
the pharmacist in the create-exchange dialog. Nullable with no default:
every pre-feature row is NULL (no backfill — the value is only knowable
from the physical product).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b7c8d9e0f1a2"
down_revision: str | None = "y3z4a5b6c7d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "exchanges",
        sa.Column("lot_number", sa.String(length=64), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("exchanges", "lot_number")
