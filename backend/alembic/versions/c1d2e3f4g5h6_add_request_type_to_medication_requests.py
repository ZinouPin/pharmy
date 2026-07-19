"""add request_type to medication_requests

Revision ID: c1d2e3f4g5h6
Revises: b08e286c5bc8
Create Date: 2026-07-19 12:00:00.000000

Adds a ``request_type`` discriminator column to ``medication_requests`` so the
same row can carry either a prescription (today's behaviour) or a medication
package photo (new behaviour). The two types share the same image column,
the same lifecycle, the same notification fan-out, the same wilaya scoping,
and the same CASCADE rules — they differ only at creation time:

* Prescription: client-side OCR + redaction, optional manual review
  (`pending_manual_review` is a prescription-only state).
* Medication: server-side AI validation, no redaction, no manual review.

The default is ``'prescription'`` so every legacy row keeps the existing
behaviour with no backfill. New medication rows are inserted with
``request_type='medication'``; the persistence layer never inspects the
column for anything other than the create-pipeline branch.

Wire format is the literal string (``'prescription'`` or ``'medication'``).
A 16-char VARCHAR leaves room for future types without another migration.
The Postgres-side `request_type` is checked at the application layer; a
CHECK constraint is intentionally NOT added so the new type can be
introduced without a schema migration. (The application is the only writer.)

Down-revision: ``b08e286c5bc8`` (the prior status-widening migration).
"""
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op


revision: str = "c1d2e3f4g5h6"
down_revision: str | None = "b08e286c5bc8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "medication_requests",
        sa.Column(
            "request_type",
            sa.String(length=16),
            nullable=False,
            server_default="prescription",
        ),
    )
    # Index the column so the pharmacist feed's new "Prescription" vs
    # "Medication" tab can filter without a full table scan once the
    # request volume grows. The existing (status, expires_at, created_at)
    # composite is not portable across types, so a dedicated index is
    # the right tool.
    op.create_index(
        "ix_med_req_request_type",
        "medication_requests",
        ["request_type"],
    )


def downgrade() -> None:
    op.drop_index("ix_med_req_request_type", table_name="medication_requests")
    op.drop_column("medication_requests", "request_type")
