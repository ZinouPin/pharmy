"""add upload_attempts table for upload rate limiting

Revision ID: o4p5q6r7s8t9
Revises: n3o4p5q6r7s8
Create Date: 2026-07-10 17:00:00.000000

Append-only table backing the per-(hashed-IP, identifier) sliding-window
upload rate limiters (F7.1 Part 3). Only the salted IP hash is stored; the
raw client IP is never persisted (same privacy strategy as login_attempts).
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "o4p5q6r7s8t9"
down_revision: str | None = "n3o4p5q6r7s8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "upload_attempts",
        sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True),
        # SHA-256 hex (64 chars). Null when no client IP is available.
        sa.Column("ip_hash", sa.String(length=64), nullable=True),
        sa.Column("identifier", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=32), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index(
        "ix_upload_attempts_ip_kind_created",
        "upload_attempts",
        ["ip_hash", "kind", "created_at"],
    )
    op.create_index(
        "ix_upload_attempts_identifier_kind_created",
        "upload_attempts",
        ["identifier", "kind", "created_at"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_upload_attempts_identifier_kind_created", table_name="upload_attempts"
    )
    op.drop_index("ix_upload_attempts_ip_kind_created", table_name="upload_attempts")
    op.drop_table("upload_attempts")
