"""add device_tokens table for native push (Android FCM / Windows WNS)

Revision ID: x2y3z4a5b6c7
Revises: w1x2y3z4a5b6
Create Date: 2026-09-09 00:00:00.000000

Standard Web Push cannot play a site-provided sound while backgrounded
(WHATWG NotificationOptions has no `sound` member), so native apps need
their own push destinations. One row per native token (globally unique);
a user may own many rows (phone + PC + reinstalls). Deleting a user
cascades (mirrors push_subscriptions). Invalid tokens reported by the
push provider are deleted at send time.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "x2y3z4a5b6c7"
down_revision: str | None = "w1x2y3z4a5b6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "device_tokens",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("platform", sa.String(length=16), nullable=False),
        sa.Column("token", sa.Text(), nullable=False),
        sa.Column("app_version", sa.String(length=64), nullable=False, server_default=""),
        sa.Column(
            "last_seen",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token"),
    )
    op.create_index(
        "ix_device_tokens_user_id",
        "device_tokens",
        ["user_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_device_tokens_user_id", table_name="device_tokens")
    op.drop_table("device_tokens")
