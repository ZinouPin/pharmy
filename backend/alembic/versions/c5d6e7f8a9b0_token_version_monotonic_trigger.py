"""token_version monotonic trigger

Revision ID: c5d6e7f8a9b0
Revises: b4c5d6e7f8a9
Create Date: 2026-06-22 02:00:00.000000

Phase 16 (M2) — installs a BEFORE UPDATE trigger on users that raises if
NEW.token_version < OLD.token_version. This makes token_version monotonic at
the DB level, closing the Phase-15 M2 finding where a DB admin (or a bug)
could roll the column back and re-validate previously-invalidated JWTs.

Normal app paths (suspend/reactivate/logout-all) only ever INCREMENT the
column, so they are unaffected. The trigger raises with a clear message so
the application sees a psycopg.errors.RaiseException and the rollback aborts.

SQLite has no equivalent; the trigger is created only on Postgres (the
migration's `op.execute` is dialect-agnostic but the SQL is Postgres-specific
— guarded by a dialect check so the SQLite test path skips cleanly).
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c5d6e7f8a9b0'
down_revision: Union[str, Sequence[str], None] = 'b4c5d6e7f8a9'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


_TRIGGER_FN_SQL = """
CREATE OR REPLACE FUNCTION enforce_token_version_monotonic()
RETURNS trigger AS $$
BEGIN
    IF NEW.token_version < OLD.token_version THEN
        RAISE EXCEPTION
            'token_version may not decrease (old=%, new=%) — refusing rollback',
            OLD.token_version, NEW.token_version
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
"""

_TRIGGER_SQL = """
CREATE TRIGGER trg_token_version_monotonic
BEFORE UPDATE OF token_version ON users
FOR EACH ROW
EXECUTE FUNCTION enforce_token_version_monotonic();
"""


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        # SQLite (test suite) has no CREATE FUNCTION; the monotonic contract is
        # enforced in production only. Documented limitation.
        return
    op.execute(_TRIGGER_FN_SQL)
    op.execute(_TRIGGER_SQL)


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    op.execute("DROP TRIGGER IF EXISTS trg_token_version_monotonic ON users")
    op.execute("DROP FUNCTION IF EXISTS enforce_token_version_monotonic()")
