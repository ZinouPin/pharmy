"""add performance indexes on hot-path columns

Revision ID: f2b3c4d5e6f7
Revises: e1a2b3c4d5e6
Create Date: 2026-06-21 00:00:00.000000

Phase 12 (O10) — adds the indexes Phase 11 identified as missing. These back
the hot-path dashboard/analytics COUNT queries and the history/list lookups
that currently do sequential scans:

  * medication_requests(patient_id)            — patient dashboard/history
  * medication_requests(status)                — status-filtered counts
  * medication_requests(status, expires_at)    — active+unexpired filter
  * medication_requests(created_at)            — newest-first ordering + search
  * pharmacy_responses(request_id)             — list responses for a request
  * pharmacy_responses(pharmacist_id)          — pharmacist dashboard/analytics

All are non-unique btree indexes. CONCURRENTLY is not used so the migration
runs inside the transaction; for a beta-scale dataset (<1M rows) the brief
table lock is acceptable. For larger data, build the indexes CONCURRENTLY out
of band and remove the inline DDL.
"""
from typing import Sequence, Union

from alembic import op


# revision identifiers, used by Alembic.
revision: str = 'f2b3c4d5e6f7'
down_revision: Union[str, Sequence[str], None] = 'e1a2b3c4d5e6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_index(
        'ix_med_req_patient_id',
        'medication_requests',
        ['patient_id'],
        unique=False,
    )
    op.create_index(
        'ix_med_req_status',
        'medication_requests',
        ['status'],
        unique=False,
    )
    op.create_index(
        'ix_med_req_status_expires_at',
        'medication_requests',
        ['status', 'expires_at'],
        unique=False,
    )
    op.create_index(
        'ix_med_req_created_at',
        'medication_requests',
        ['created_at'],
        unique=False,
    )
    op.create_index(
        'ix_resp_request_id',
        'pharmacy_responses',
        ['request_id'],
        unique=False,
    )
    op.create_index(
        'ix_resp_pharmacist_id',
        'pharmacy_responses',
        ['pharmacist_id'],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_resp_pharmacist_id', table_name='pharmacy_responses')
    op.drop_index('ix_resp_request_id', table_name='pharmacy_responses')
    op.drop_index('ix_med_req_created_at', table_name='medication_requests')
    op.drop_index('ix_med_req_status_expires_at', table_name='medication_requests')
    op.drop_index('ix_med_req_status', table_name='medication_requests')
    op.drop_index('ix_med_req_patient_id', table_name='medication_requests')
