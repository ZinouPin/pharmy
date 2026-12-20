"""add admin-controlled GPS columns to pharmacist_profiles

Revision ID: y3z4a5b6c7d8
Revises: x2y3z4a5b6c7
Create Date: 2026-09-17 00:00:00.000000

The pharmacist-entered ``pharmacy_address`` (free text, patient facing)
is joined by two independent nullable coordinate columns owned ONLY by
admins. Nullable with no default: every pre-feature row is NULL until an
admin sets it via the admin GPS endpoint. No data migration — addresses
are never geocoded or converted.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "y3z4a5b6c7d8"
down_revision: str | None = "x2y3z4a5b6c7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "pharmacist_profiles",
        sa.Column("gps_latitude", sa.Float(), nullable=True),
    )
    op.add_column(
        "pharmacist_profiles",
        sa.Column("gps_longitude", sa.Float(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("pharmacist_profiles", "gps_longitude")
    op.drop_column("pharmacist_profiles", "gps_latitude")
