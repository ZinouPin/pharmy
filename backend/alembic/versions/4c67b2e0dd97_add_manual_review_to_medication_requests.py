"""add manual review columns to medication_requests

Revision ID: 4c67b2e0dd97
Revises: 605d7c6d7073
Create Date: 2026-07-18 16:31:11.828057

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "4c67b2e0dd97"
down_revision: str | None = "605d7c6d7073"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "medication_requests",
        sa.Column("manual_review_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "medication_requests",
        sa.Column("manual_review_locked_by", sa.Uuid(), nullable=True),
    )
    op.add_column(
        "medication_requests",
        sa.Column("manual_review_lock_expires_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_med_req_manual_review_locked_by",
        "medication_requests",
        "users",
        ["manual_review_locked_by"],
        ["id"],
        ondelete="SET NULL",
    )


def downgrade() -> None:
    op.drop_constraint("fk_med_req_manual_review_locked_by", "medication_requests", type_="foreignkey")
    op.drop_column("medication_requests", "manual_review_lock_expires_at")
    op.drop_column("medication_requests", "manual_review_locked_by")
    op.drop_column("medication_requests", "manual_review_expires_at")
