#!/usr/bin/env bash
# Pharmy — verify the most recent backup is restorable (Phase F8.9).
#
# This script is intended to be run AFTER every backup completes (or on a
# weekly schedule) to catch silent corruption. It spins up a temporary
# postgres container, restores the latest DB backup into it, and runs a
# minimal smoke query. If the restore + query succeed, the backup is
# considered verified.
#
# Usage:
#   ./infra/scripts/verify-backup.sh
#
# Exit codes:
#   0  backup verified (DB restored, smoke query succeeded)
#   1  no backup found
#   2  restore failed
#   3  smoke query failed
#   4  docker / pg_isready failed

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
SECRETS_DIR="${ROOT_DIR}/infra/secrets"

# --- preflight ------------------------------------------------------------
LATEST_DB="$(ls -1t "${BACKUP_DIR}"/pharmy-DB-*.sql.gz 2>/dev/null | head -1 || true)"
if [[ -z "${LATEST_DB}" ]]; then
  echo "ERROR: no DB backup found in ${BACKUP_DIR}" >&2
  exit 1
fi
PG_PASS="$(cat "${SECRETS_DIR}/postgres_password.txt" 2>/dev/null || true)"
if [[ -z "${PG_PASS}" ]]; then
  echo "ERROR: postgres_password.txt missing under ${SECRETS_DIR}" >&2
  exit 1
fi

# --- spin up a throwaway postgres container ------------------------------
VERIFY_CONTAINER="pharmy-backup-verify-$$"
echo "[verify] using ${VERIFY_CONTAINER}"
cleanup() {
  docker rm -f "${VERIFY_CONTAINER}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker run -d --rm --name "${VERIFY_CONTAINER}" \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=verify \
  postgres:16-alpine >/dev/null

# Wait for postgres to be ready.
for i in {1..30}; do
  if docker exec "${VERIFY_CONTAINER}" pg_isready -U postgres -d verify >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
if ! docker exec "${VERIFY_CONTAINER}" pg_isready -U postgres -d verify >/dev/null 2>&1; then
  echo "ERROR: postgres container did not become ready in 30s" >&2
  exit 4
fi

# --- restore the dump into the verify DB ---------------------------------
echo "[verify] restoring $(basename "${LATEST_DB}")"
if ! gunzip -c "${LATEST_DB}" | docker exec -i "${VERIFY_CONTAINER}" \
     psql -U postgres -d verify -v ON_ERROR_STOP=1 >/dev/null 2>&1; then
  echo "ERROR: restore FAILED" >&2
  exit 2
fi

# --- smoke query ---------------------------------------------------------
# These are queries that should succeed against any healthy pharmy DB.
SMOKE_QUERIES=(
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';"
  "SELECT count(*) FROM users;"
  "SELECT count(*) FROM medication_requests;"
  "SELECT count(*) FROM notifications;"
)

for q in "${SMOKE_QUERIES[@]}"; do
  if ! docker exec "${VERIFY_CONTAINER}" \
       psql -U postgres -d verify -tAc "${q}" >/dev/null 2>&1; then
    echo "ERROR: smoke query failed: ${q}" >&2
    exit 3
  fi
done

echo "[verify] backup $(basename "${LATEST_DB}") restored and verified OK"
