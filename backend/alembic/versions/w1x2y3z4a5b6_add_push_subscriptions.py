"""add push_subscriptions table for Web Push background notifications

Revision ID: w1x2y3z4a5b6
Revises: z9y8x7w6v5u4
Create Date: 2026-09-09 00:00:00.000000

Background delivery (minimised Chrome, backgrounded phone browser, closed
Pharmy tab) requires the Web Push protocol: the backend POSTs an encrypted
payload to the browser's push service, which wakes the service worker even
when no page is open. The foreground SSE path cannot do that.

One row per browser endpoint (globally unique); a user may own several rows
(phone + desktop + multiple browsers). Deleting a user cascades (mirrors the
notifications table). 410/404 from a push service deletes the row at send
time so fan-out stays cheap.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "w1x2y3z4a5b6"
down_revision: str | None = "z9y8x7w6v5u4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "push_subscriptions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("endpoint", sa.Text(), nullable=False),
        sa.Column("p256dh", sa.String(length=255), nullable=False),
        sa.Column("auth", sa.String(length=255), nullable=False),
        sa.Column("user_agent", sa.String(length=512), nullable=False, server_default=""),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("endpoint"),
    )
    op.create_index(
        "ix_push_subscriptions_user_id",
        "push_subscriptions",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_push_subscriptions_user_id", table_name="push_subscriptions")
    op.drop_table("push_subscriptions")
