"""add indexes for accepted_response_id / fulfilled_by_response_id FKs

Revision ID: n3o4p5q6r7s8
Revises: m2n3o4p5q6r7
Create Date: 2026-07-08 21:30:00.000000

These two columns on ``medication_requests`` are FKs to
``pharmacy_responses.id`` with ``ondelete='SET NULL'``. Every deletion of a
``pharmacy_responses`` row forces Postgres to find every referencing row in
``medication_requests`` to NULL out the FK. Without an index on these
columns that lookup is a full table scan (and a lock-escalation / deadlock
risk under concurrent request mutations). Add plain B-tree indexes so the
ON DELETE SET NULL action is an index lookup instead.

``accepted_response_id`` is also used directly by the feed/detail mapper to
resolve the accepted pharmacist; ``fulfilled_by_response_id`` is read by the
analytics rollups. Both benefit from the index beyond the FK action.
"""
from collections.abc import Sequence

from alembic import op


revision: str = "n3o4p5q6r7s8"
down_revision: str | None = "m2n3o4p5q6r7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ix_medication_requests_accepted_response_id",
        "medication_requests",
        ["accepted_response_id"],
    )
    op.create_index(
        "ix_medication_requests_fulfilled_by_response_id",
        "medication_requests",
        ["fulfilled_by_response_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_medication_requests_fulfilled_by_response_id",
        table_name="medication_requests",
    )
    op.drop_index(
        "ix_medication_requests_accepted_response_id",
        table_name="medication_requests",
    )
