"""add pending_fulfillment state + fulfilment tracking columns

Revision ID: g6e7f8a9b0c1
Revises: c5d6e7f8a9b0
Create Date: 2026-06-28 20:00:00.000000

Phase 17 — two-step fulfilment flow.

Before this migration, accepting a pharmacy response immediately marked the
medication request as ``fulfilled``. After this migration, acceptance sets a
new intermediate state ``pending_fulfillment`` and only the responding
pharmacist can flip the request to ``fulfilled`` via the new confirm endpoint.
Patients may also cancel their acceptance (rolling back to ``active``).

To support the new lifecycle and per-request analytics, two columns are added:

  * ``fulfilled_at`` — wall-clock timestamp the pharmacist confirmed fulfilment.
  * ``fulfilled_by_response_id`` — the pharmacy response that confirmed it
    (FK to ``pharmacy_responses.id`` with SET NULL on delete, matching the
    Phase 14 policy on ``accepted_response_id``; both are historical markers
    so we don't want to lose them if a response row is removed).

The status column is plain ``String(20)`` (no CHECK constraint today), so the
new value fits without an enum migration. We intentionally keep it that way to
match existing code that already treats status as a free string.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'g6e7f8a9b0c1'
down_revision: Union[str, Sequence[str], None] = 'c5d6e7f8a9b0'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Add fulfilment-tracking columns.

    Both columns are nullable — pre-existing fulfilled requests have no
    fulfilment timestamp or response id (the legacy single-step accept path
    did not record them).
    """
    op.add_column(
        'medication_requests',
        sa.Column('fulfilled_at', sa.DateTime(timezone=True), nullable=True),
    )
    op.add_column(
        'medication_requests',
        sa.Column(
            'fulfilled_by_response_id',
            sa.Uuid(),
            nullable=True,
        ),
    )
    # FK uses use_alter to coexist with the existing accepted_response_id FK
    # (both columns reference pharmacy_responses.id, which would otherwise
    # create a cycle on dialects that don't ALTER to break it).
    op.create_foreign_key(
        'fk_med_req_fulfilled_by_response',
        'medication_requests',
        'pharmacy_responses',
        ['fulfilled_by_response_id'],
        ['id'],
        ondelete='SET NULL',
    )


def downgrade() -> None:
    """Reverse the migration."""
    op.drop_constraint(
        'fk_med_req_fulfilled_by_response',
        'medication_requests',
        type_='foreignkey',
    )
    op.drop_column('medication_requests', 'fulfilled_by_response_id')
    op.drop_column('medication_requests', 'fulfilled_at')