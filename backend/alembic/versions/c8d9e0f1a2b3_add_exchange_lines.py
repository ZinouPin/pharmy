"""add exchange_lines table for multi-medication exchanges

Revision ID: c8d9e0f1a2b3
Revises: b7c8d9e0f1a2
Create Date: 2026-09-18 00:00:00.000000

One exchange can now carry several medication lines, each with its own
product, quantity, prices, lot number and expiration date. New table
only — existing single-medication rows are untouched (their detail
stays on the header columns + exchange_expirations).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c8d9e0f1a2b3"
down_revision: str | None = "b7c8d9e0f1a2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "exchange_lines",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("exchange_id", sa.Uuid(), nullable=False),
        sa.Column("medication_code", sa.String(length=20), nullable=True),
        sa.Column("medication_name", sa.String(length=300), nullable=False),
        sa.Column("medication_dci", sa.String(length=300), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("price_per_box", sa.Numeric(precision=10, scale=2), nullable=True),
        sa.Column("total_price", sa.Numeric(precision=10, scale=2), nullable=True),
        sa.Column("lot_number", sa.String(length=64), nullable=True),
        sa.Column("expiration_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["exchange_id"], ["exchanges.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "ix_exchange_lines_exchange",
        "exchange_lines",
        ["exchange_id"],
    )


def downgrade() -> None:
    op.drop_index("ix_exchange_lines_exchange", table_name="exchange_lines")
    op.drop_table("exchange_lines")
