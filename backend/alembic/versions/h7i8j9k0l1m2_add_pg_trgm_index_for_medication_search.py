"""add pg_trgm GIN index for medication description search

Revision ID: h7i8j9k0l1m2
Revises: f4e5d6c7b8a9
Create Date: 2026-07-01 17:00:00.000000

ENG-010 — adds a GIN trigram index on ``lower(description)`` so that
``LIKE '%term%'`` searches use an index scan instead of a sequential scan.

Why a B-tree cannot help:
  A standard B-tree index on ``description`` or ``lower(description)``
  supports equality and prefix queries (``LIKE 'term%'``) but not infix
  queries (``LIKE '%term%'``) because the leading wildcard prevents a
  prefix-based tree traversal.

Why pg_trgm solves it:
  The ``pg_trgm`` extension decomposes text into 3-character substrings
  (trigrams). A GIN index on ``lower(description) gin_trgm_ops`` allows
  PostgreSQL to find candidate rows by matching trigrams common to the
  search term and the indexed text, then recheck with the original LIKE
  predicate.  The planner automatically uses this index — no query changes
  are needed.
"""
from typing import Sequence, Union

from alembic import op


revision: str = "h7i8j9k0l1m2"
down_revision: Union[str, Sequence[str], None] = "f4e5d6c7b8a9"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # Enable the extension (idempotent).
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")
    # GIN trigram index on lower(description) for case-insensitive LIKE.
    # Uses raw SQL because Alembic's create_index does not support expression
    # indexes with operator classes.
    op.execute(
        "CREATE INDEX ix_medication_requests_description_trgm "
        "ON medication_requests USING GIN (lower(description) gin_trgm_ops)"
    )


def downgrade() -> None:
    op.drop_index("ix_medication_requests_description_trgm", table_name="medication_requests")
    # Intentionally do NOT drop pg_trgm — other indexes or code may depend on
    # the extension being present at the cluster level.
