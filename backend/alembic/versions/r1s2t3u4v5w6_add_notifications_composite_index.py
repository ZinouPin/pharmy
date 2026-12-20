"""add composite index on notifications(user_id, is_read, created_at DESC)

Revision ID: r1s2t3u4v5w6
Revises: c1d2e3f4g5h6
Create Date: 2026-07-20 10:00:00.000000

The existing user_id index on the notifications table provides fast lookup by
user, but the two common query patterns — unread count (WHERE user_id = ? AND
is_read = False) and the feed list (WHERE user_id = ? ORDER BY created_at DESC)
— both benefit from a composite index that includes all three columns. Without
it both queries fall back to a filter + sort on the user_id index, which gets
slower as the table grows.

The index is ordered by created_at DESC so the ORDER BY clause is already
satisfied by the index order (no separate sort step).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "r1s2t3u4v5w6"
down_revision: str | None = "c1d2e3f4g5h6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ix_notifications_user_id_is_read_created_at",
        "notifications",
        ["user_id", "is_read", sa.text("created_at DESC")],
        postgresql_using="btree",
    )


def downgrade() -> None:
    op.drop_index(
        "ix_notifications_user_id_is_read_created_at",
        table_name="notifications",
    )
