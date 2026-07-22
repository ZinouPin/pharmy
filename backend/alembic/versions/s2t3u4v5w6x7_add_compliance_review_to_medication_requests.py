"""add compliance review columns to medication_requests

Revision ID: s2t3u4v5w6x7
Revises: r1s2t3u4v5w6
Create Date: 2026-07-22 10:00:00.000000

Adds five nullable columns to ``medication_requests`` that support the
AI-assisted psychotropic prescription compliance review feature (see
``AI_Compliance_Review_Implementation_Spec.md``):

- ``compliance_status`` — lifecycle marker (NULL / 'flagged' / 'approved' /
  'rejected' / 'expired').
- ``compliance_report`` — JSON blob with the AI indicator map produced by
  the configured vision provider.
- ``compliance_provider`` — which provider was used ('gemini' / 'openrouter').
- ``compliance_checked_at`` — when the AI check ran.
- ``compliance_review_expires_at`` — TTL deadline for the admin compliance
  review queue.

All columns are nullable; no backfill is needed. Legacy rows are NULL
(compliance feature was not active). The existing ``ix_med_req_status``
index covers the ``status='compliance_review_pending'`` query used by the
admin queue, so no additional index is required.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "s2t3u4v5w6x7"
down_revision: str | None = "r1s2t3u4v5w6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "medication_requests",
        sa.Column("compliance_status", sa.String(32), nullable=True),
    )
    op.add_column(
        "medication_requests",
        sa.Column("compliance_report", sa.JSON(), nullable=True),
    )
    op.add_column(
        "medication_requests",
        sa.Column("compliance_provider", sa.String(32), nullable=True),
    )
    op.add_column(
        "medication_requests",
        sa.Column("compliance_checked_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        "medication_requests",
        sa.Column("compliance_review_expires_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("medication_requests", "compliance_review_expires_at")
    op.drop_column("medication_requests", "compliance_checked_at")
    op.drop_column("medication_requests", "compliance_provider")
    op.drop_column("medication_requests", "compliance_report")
    op.drop_column("medication_requests", "compliance_status")
