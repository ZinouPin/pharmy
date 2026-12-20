"""widen medication_requests status to 32

Revision ID: b08e286c5bc8
Revises: 4c67b2e0dd97
Create Date: 2026-07-18 19:19:04.428522

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'b08e286c5bc8'
down_revision: Union[str, Sequence[str], None] = '4c67b2e0dd97'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Widen status to fit ``pending_manual_review`` (22 chars > old 20).

    New moderation lifecycle values:
      * ``pending_manual_review`` (admin reviewing a manually-redacted request)

    The previous ``String(20)`` truncated the new value. The new ``String(32)``
    is sized for current + reasonable future statuses.
    """
    op.alter_column(
        "medication_requests",
        "status",
        existing_type=sa.String(length=20),
        type_=sa.String(length=32),
        existing_nullable=False,
    )


def downgrade() -> None:
    """Revert to ``String(20)`` — will fail if any row holds a 21+ char status.

    ``pending_manual_review`` is the only such value, and only rows in
    that status block the downgrade (rollback leaves them; ops must sweep
    them first).
    """
    op.alter_column(
        "medication_requests",
        "status",
        existing_type=sa.String(length=32),
        type_=sa.String(length=20),
        existing_nullable=False,
    )
