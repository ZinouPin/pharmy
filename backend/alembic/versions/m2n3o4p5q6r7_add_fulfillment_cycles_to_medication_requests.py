"""add fulfillment_cycles to medication_requests

Revision ID: m2n3o4p5q6r7
Revises: l1m2n3o4p5q6
Create Date: 2026-07-07 22:00:00.000000

"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "m2n3o4p5q6r7"
down_revision: str | None = "l1m2n3o4p5q6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Counter for the confirm / undo loop. Bumped on every successful
    # confirm (either party). The service layer caps at < 2 cycles.
    # Existing rows default to 0 (no confirms yet) and behave as before.
    op.add_column(
        "medication_requests",
        sa.Column(
            "fulfillment_cycles",
            sa.Integer(),
            nullable=False,
            server_default=sa.text("0"),
        ),
    )


def downgrade() -> None:
    op.drop_column("medication_requests", "fulfillment_cycles")
