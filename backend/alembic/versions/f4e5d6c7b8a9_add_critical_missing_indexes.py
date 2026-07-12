"""add critical missing indexes on users, notifications, login_attempts

Revision ID: f4e5d6c7b8a9
Revises: g6e7f8a9b0c1
Create Date: 2026-07-01 16:30:00.000000

ENG-009 — adds the four missing indexes identified in PASS 4:

  * users(role, status)        — admin listing and count queries
  * notifications(user_id, is_read) — unread badge and mark-all-read
  * notifications(is_read, created_at) — read-notification cleanup job
  * login_attempts(created_at)       — login-attempt cleanup job

Without these indexes, the affected queries degrade linearly as tables grow.
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = "f4e5d6c7b8a9"
down_revision: Union[str, Sequence[str], None] = "g6e7f8a9b0c1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # 1. users(role, status) — admin dashboard counts + user listing
    op.create_index(
        "ix_users_role_status",
        "users",
        ["role", "status"],
        unique=False,
    )

    # 2. notifications(user_id, is_read) — unread badge + mark-all-read
    op.create_index(
        "ix_notifications_user_read",
        "notifications",
        ["user_id", "is_read"],
        unique=False,
    )

    # 3. notifications(is_read, created_at) — retention cleanup job
    op.create_index(
        "ix_notifications_read_created",
        "notifications",
        ["is_read", "created_at"],
        unique=False,
    )

    # 4. login_attempts(created_at) — retention cleanup job
    op.create_index(
        "ix_login_attempts_created_at",
        "login_attempts",
        ["created_at"],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_login_attempts_created_at", table_name="login_attempts")
    op.drop_index("ix_notifications_read_created", table_name="notifications")
    op.drop_index("ix_notifications_user_read", table_name="notifications")
    op.drop_index("ix_users_role_status", table_name="users")
