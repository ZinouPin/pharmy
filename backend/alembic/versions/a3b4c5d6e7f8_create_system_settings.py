"""create system_settings table

Revision ID: a3b4c5d6e7f8
Revises: f2b3c4d5e6f7
Create Date: 2026-06-22 00:00:00.000000

Phase 14 (O2) — DB-backed maintenance mode. Makes the maintenance flag
transactional with its audit row (fixing C2) and durable across restarts /
workers (fixing the Phase-8 multi-worker limitation).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a3b4c5d6e7f8'
down_revision: Union[str, Sequence[str], None] = 'f2b3c4d5e6f7'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'system_settings',
        sa.Column('key', sa.String(length=64), nullable=False),
        sa.Column('value', sa.String(length=255), nullable=False),
        sa.Column(
            'updated_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.Column('updated_by', sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(['updated_by'], ['users.id']),
        sa.PrimaryKeyConstraint('key'),
    )
    # Seed the maintenance row so reads never see a missing-key surprise.
    op.execute(
        "INSERT INTO system_settings (key, value) VALUES ('maintenance_enabled', 'false')"
    )


def downgrade() -> None:
    op.drop_table('system_settings')
