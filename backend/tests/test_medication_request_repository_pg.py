"""Postgres-only regression: SELECT DISTINCT over MedicationRequest
with a populated JSON column (compliance_report) must not raise
"could not identify an equality operator for type json".

The fix replaces SELECT DISTINCT on the full model row with a
subquery that SELECT DISTINCT on pharmacy_responses.request_id
(UUID, has equality) and filters by ``id IN (...)``.

These tests connect DIRECTLY to the configured Postgres, so they
skip unless DATABASE_URL points at Postgres.
"""
import uuid

import psycopg
import pytest

from app.core.config import settings


pytestmark = pytest.mark.skipif(
    not settings.DATABASE_URL.startswith("postgres"),
    reason="JSON-column DISTINCT regression is Postgres-only; SQLite has equality",
)


def _dsn():
    return settings.DATABASE_URL.replace("postgresql+psycopg://", "postgresql://")


def test_distinct_on_full_row_with_json_column_fails_postgres():
    """SELECT DISTINCT on a table with a JSON column raises
    "could not identify an equality operator for type json" on Postgres.
    The subquery-IN pattern (avoiding DISTINCT on the wide row) must work.
    """
    with psycopg.connect(_dsn()) as conn:
        with conn.cursor() as cur:
            cur.execute("""
                CREATE TEMP TABLE test_distinct_json (
                    id UUID PRIMARY KEY,
                    name TEXT NOT NULL,
                    report JSON,
                    created_at TIMESTAMP DEFAULT NOW()
                )
            """)
            cur.execute("""
                CREATE TEMP TABLE test_distinct_child (
                    parent_id UUID REFERENCES test_distinct_json(id),
                    owner_id UUID
                )
            """)
            rid = uuid.uuid4()
            oid = uuid.uuid4()
            cur.execute(
                "INSERT INTO test_distinct_json (id, name, report) VALUES (%s, %s, %s)",
                (rid, "test", '{"verdict":"pass"}'),
            )
            cur.execute(
                "INSERT INTO test_distinct_child (parent_id, owner_id) VALUES (%s, %s)",
                (rid, oid),
            )
            conn.commit()

            # The OLD pattern: SELECT DISTINCT on the wide row with JSON column.
            # This MUST raise the equality operator error on Postgres.
            with pytest.raises(psycopg.errors.UndefinedFunction) as excinfo:
                cur.execute("""
                    SELECT DISTINCT t.*
                    FROM test_distinct_json t
                    JOIN test_distinct_child c ON c.parent_id = t.id
                    WHERE c.owner_id = %s
                """, (oid,))
            assert "equality operator" in str(excinfo.value)

            # The NEW pattern: subquery-IN on the ID column only (no DISTINCT on JSON).
            cur.execute("""
                SELECT t.*
                FROM test_distinct_json t
                WHERE t.id IN (
                    SELECT DISTINCT c.parent_id
                    FROM test_distinct_child c
                    WHERE c.owner_id = %s
                )
            """, (oid,))
            rows = cur.fetchall()
            assert len(rows) == 1
            assert rows[0][0] == rid
