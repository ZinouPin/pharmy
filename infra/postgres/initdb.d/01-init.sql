# Pharmy — Postgres init scripts (Phase F8.7).
#
# This directory is bind-mounted into the postgres container at
# /docker-entrypoint-initdb.d. Any *.sql or *.sh file in this directory is
# executed ON FIRST START of the database (when the data directory is
# empty). Subsequent container restarts DO NOT re-run these scripts.
#
# We use this for:
#   * Creating the `pharmy` database owner role (postgres superuser
#     already exists; we just grant our app user the right defaults).
#   * Enabling the pg_trgm extension used for fuzzy search on medication
#     request descriptions (Phase 7 H7 migration).
#   * Setting the application user's connection limit.
#
# A failure in any of these stops database creation, so each statement is
# idempotent (IF NOT EXISTS) where possible.

-- The `pharmy` user is created by the POSTGRES_USER env var; we just
-- configure it.
ALTER USER pharmy SET statement_timeout = '30s';
ALTER USER pharmy SET idle_in_transaction_session_timeout = '60s';

-- The `pg_trgm` extension powers the search index. The Phase 7 migration
-- `h7i8j9k0l1m2_add_pg_trgm_index_for_medication_search.py` already creates
-- this index; we just need the extension available at CREATE EXTENSION time.
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The `uuid-ossp` extension is used by some UUID defaults; safe to install.
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
