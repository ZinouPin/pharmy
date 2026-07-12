"""add_default_wilaya_to_users

Adds a ``default_wilaya_code`` column to the ``users`` table so a patient
can save a single wilaya as their default location. The saved code is
used by the frontend to preselect the patient's wilaya when creating a
new medication request — it is NOT used for any server-side targeting
(the request still carries its own explicit ``wilaya_codes`` list).

The column is NULL-able with no server default, so existing users
(patients, pharmacists, admins) keep working unchanged: ``NULL`` means
"no preference", and the create-request form falls back to its current
empty behaviour.

Pharmacists are unaffected by this column — their multi-wilaya targeting
lives on ``pharmacist_profiles.wilaya_codes`` (added in revision
``61726f65d295``), which is now editable post-registration via the new
``PUT /me/pharmacist-profile`` endpoint. This migration only adds the
patient-side default.

Revision ID: 7a8b9c0d1e2f
Revises: 61726f65d295
Create Date: 2026-07-05 21:10:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = "7a8b9c0d1e2f"
down_revision: Union[str, Sequence[str], None] = "61726f65d295"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    # users.default_wilaya_code (NULL-able — no server default needed for a
    # nullable column on an existing table; existing rows stay NULL).
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column("default_wilaya_code", sa.String(length=2), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("users") as batch:
        batch.drop_column("default_wilaya_code")
