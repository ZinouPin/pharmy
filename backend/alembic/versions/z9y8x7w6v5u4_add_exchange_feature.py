"""add exchange feature tables

Revision ID: z9y8x7w6v5u4
Revises: s2t3u4v5w6x7
Create Date: 2026-09-01
"""
from collections.abc import Sequence
import sqlalchemy as sa
from alembic import op
import uuid

revision: str = "z9y8x7w6v5u4"
down_revision: str | None = "s2t3u4v5w6x7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "exchanges",
        sa.Column("id", sa.Uuid(), nullable=False, default=uuid.uuid4),
        sa.Column("creator_id", sa.Uuid(), nullable=False),
        sa.Column("intent", sa.String(length=10), nullable=False),
        sa.Column("medication_code", sa.String(length=20), nullable=True),
        sa.Column("medication_name", sa.String(length=300), nullable=False),
        sa.Column("medication_dci", sa.String(length=300), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("price_per_box", sa.Numeric(10, 2), nullable=True),
        sa.Column("total_price", sa.Numeric(10, 2), nullable=True),
        sa.Column("wilaya_codes", sa.String(length=200), nullable=False, server_default=""),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="active"),
        sa.Column("description", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["creator_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_exchanges_status", "exchanges", ["status"])
    op.create_index("ix_exchanges_creator", "exchanges", ["creator_id"])
    op.create_index("ix_exchanges_medication_code", "exchanges", ["medication_code"])
    op.create_index("ix_exchanges_valid_until", "exchanges", ["valid_until"])
    op.create_index("ix_exchanges_intent", "exchanges", ["intent"])

    op.create_table(
        "exchange_expirations",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("exchange_id", sa.Uuid(), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("expiration_date", sa.DateTime(timezone=True), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["exchange_id"], ["exchanges.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_exchange_expirations_exchange", "exchange_expirations", ["exchange_id"])

    op.create_table(
        "exchange_offers",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("exchange_id", sa.Uuid(), nullable=False),
        sa.Column("creator_id", sa.Uuid(), nullable=False),
        sa.Column("parent_offer_id", sa.Uuid(), nullable=True),
        sa.Column("medication_code", sa.String(length=20), nullable=True),
        sa.Column("medication_name", sa.String(length=300), nullable=True),
        sa.Column("medication_dci", sa.String(length=300), nullable=True),
        sa.Column("quantity", sa.Integer(), nullable=True),
        sa.Column("price_per_box", sa.Numeric(10, 2), nullable=True),
        sa.Column("total_price", sa.Numeric(10, 2), nullable=True),
        sa.Column("message", sa.Text(), nullable=True),
        sa.Column("valid_until", sa.DateTime(timezone=True), nullable=True),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="pending"),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.ForeignKeyConstraint(["creator_id"], ["users.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["exchange_id"], ["exchanges.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["parent_offer_id"], ["exchange_offers.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index("ix_exchange_offers_exchange", "exchange_offers", ["exchange_id"])
    op.create_index("ix_exchange_offers_creator", "exchange_offers", ["creator_id"])
    op.create_index("ix_exchange_offers_status", "exchange_offers", ["status"])


def downgrade() -> None:
    op.drop_table("exchange_offers")
    op.drop_table("exchange_expirations")
    op.drop_table("exchanges")
