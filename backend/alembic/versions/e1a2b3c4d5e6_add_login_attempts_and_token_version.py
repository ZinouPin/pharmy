"""add login_attempts table, token_version and locked_until on users

Revision ID: e1a2b3c4d5e6
Revises: 180c499dbac1
Create Date: 2026-06-20 20:30:00.000000

Implements:
  * Objective 2 (login brute-force protection) — new login_attempts table and
    users.locked_until.
  * Objective 6 (token invalidation) — users.token_version.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = 'e1a2b3c4d5e6'
down_revision: Union[str, Sequence[str], None] = '180c499dbac1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    # --- Objective 6: token invalidation signal ---
    op.add_column(
        'users',
        sa.Column(
            'token_version',
            sa.Integer(),
            nullable=False,
            server_default='0',
        ),
    )

    # --- Objective 2: account lockout timestamp ---
    op.add_column(
        'users',
        sa.Column('locked_until', sa.DateTime(timezone=True), nullable=True),
    )

    # --- Objective 2: login attempts audit table ---
    op.create_table(
        'login_attempts',
        sa.Column('id', sa.Uuid(), nullable=False),
        sa.Column('ip_hash', sa.String(length=64), nullable=True),
        sa.Column('email', sa.String(length=255), nullable=False),
        sa.Column(
            'success',
            sa.Boolean(),
            nullable=False,
            server_default=sa.text('false'),
        ),
        sa.Column(
            'created_at',
            sa.DateTime(timezone=True),
            server_default=sa.text('now()'),
            nullable=False,
        ),
        sa.Column('user_id', sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(['user_id'], ['users.id'], ),
        sa.PrimaryKeyConstraint('id'),
    )
    op.create_index(
        op.f('ix_login_attempts_email'),
        'login_attempts',
        ['email'],
        unique=False,
    )
    # Composite indexes for the sliding-window failure counters (hot path).
    op.create_index(
        'ix_login_attempts_ip_created',
        'login_attempts',
        ['ip_hash', 'created_at'],
        unique=False,
    )
    op.create_index(
        'ix_login_attempts_email_created',
        'login_attempts',
        ['email', 'created_at'],
        unique=False,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index(
        op.f('ix_login_attempts_email_created'), table_name='login_attempts'
    )
    op.drop_index(
        op.f('ix_login_attempts_ip_created'), table_name='login_attempts'
    )
    op.drop_index(op.f('ix_login_attempts_email'), table_name='login_attempts')
    op.drop_table('login_attempts')
    op.drop_column('users', 'locked_until')
    op.drop_column('users', 'token_version')
