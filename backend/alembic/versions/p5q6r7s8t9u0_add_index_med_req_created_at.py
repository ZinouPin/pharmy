"""add index on medication_requests.created_at for image retention sweep

Revision ID: p5q6r7s8t9u0
Revises: o4p5q6r7s8t9
Create Date: 2026-07-13 12:00:00.000000

The new retention sweep (Phase F9.2) deletes the on-disk prescription photo
for any request older than ``PRESCRIPTION_IMAGE_RETENTION_SECONDS`` (default
24h10m). The sweep's candidate query is

    SELECT id, image_path
    FROM   medication_requests
    WHERE  created_at < :cutoff
      AND  image_path <> ''
    ORDER  BY created_at ASC
    LIMIT  :batch_size

and runs on the same cadence as the existing retention_cleanup job. Without
this index the planner falls back to a seq scan once the table grows past
~10k rows, and the sweep becomes the longest single query in the cleanup
transaction.

Insert-only B-tree: no read overhead, no contention on the hot path.
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "p5q6r7s8t9u0"
down_revision: str | None = "o4p5q6r7s8t9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_index(
        "ix_med_req_created_at",
        "medication_requests",
        ["created_at"],
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index("ix_med_req_created_at", table_name="medication_requests")
