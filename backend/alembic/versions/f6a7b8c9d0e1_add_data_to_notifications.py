"""add data column to notifications for entity targeting

Revision ID: f6a7b8c9d0e1
Revises: e5f6a7b8c9d0
Create Date: 2026-09-18 00:00:00.000000

Nullable TEXT column carrying an opaque JSON string (e.g.
``{"request_id": "<uuid>"}``) so SSE frames can target the affected
entity for precise cache invalidation. NULL for all pre-feature rows
(no backfill — absence simply means "no targeting", and readers fall
back to the existing broad invalidation). Never rendered; only the
SSE payload surfaces the parsed dict to the notification's owner.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e1"
down_revision: str | None = "e5f6a7b8c9d0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "notifications",
        sa.Column("data", sa.Text(), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("notifications", "data")
