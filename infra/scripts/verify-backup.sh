#!/usr/bin/env bash
# Pharmy — verify the most recent backup is restorable (Phase F8.9, encrypted
# in F8.5 Part 5).
#
# This script is intended to be run AFTER every backup completes (or on a
# weekly schedule) to catch silent corruption. It spins up a temporary
# postgres container, restores the latest DB backup into it, and runs a
# minimal smoke query. If the restore + query succeed, the backup is
# considered verified.
#
# Encryption handling (Phase F8.5 Part 5)
# ---------------------------------------
# Backups are AES-256-CBC encrypted at rest (see backend/scripts/backup.sh).
# The encryption key lives at ${SECRETS_DIR}/backup_encryption_key. If
# the latest backup ends in .enc we decrypt it to a tempfile inside the
# docker bind-mount, restore from the tempfile, then securely delete it.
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
#   5  encryption key missing or decrypt failed

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
SECRETS_DIR="${ROOT_DIR}/infra/secrets"

# --- preflight ------------------------------------------------------------
# Accept both encrypted (.enc) and legacy plaintext (.gz) backups so the
# script works during a migration window or for one-off plaintext dumps.
LATEST_DB="$(
  {
    ls -1t "${BACKUP_DIR}"/pharmy-DB-*.sql.gz.enc 2>/dev/null || true
    ls -1t "${BACKUP_DIR}"/pharmy-DB-*.sql.gz 2>/dev/null || true
  } | head -1 || true
)"
if [[ -z "${LATEST_DB}" ]]; then
  echo "ERROR: no DB backup found in ${BACKUP_DIR}" >&2
  exit 1
fi

ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-${SECRETS_DIR}/backup_encryption_key}"
IS_ENCRYPTED=0
if [[ "${LATEST_DB}" == *.enc ]]; then
  IS_ENCRYPTED=1
  if [[ ! -s "${ENCRYPTION_KEY}" ]]; then
    echo "ERROR: backup is encrypted but key not found at ${ENCRYPTION_KEY}" >&2
    exit 5
  fi
fi

# --- spin up a throwaway postgres container ------------------------------
VERIFY_CONTAINER="pharmy-backup-verify-$$"
echo "[verify] using ${VERIFY_CONTAINER}"
PLAINTEXT_DUMP=""
cleanup() {
  docker rm -f "${VERIFY_CONTAINER}" >/dev/null 2>&1 || true
  if [[ -n "${PLAINTEXT_DUMP}" && -f "${PLAINTEXT_DUMP}" ]]; then
    if command -v shred >/dev/null 2>&1; then
      shred -u "${PLAINTEXT_DUMP}"
    else
      rm -f "${PLAINTEXT_DUMP}"
    fi
  fi
}
trap cleanup EXIT

docker run -d --rm --name "${VERIFY_CONTAINER}" \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=verify \
  -v "${BACKUP_DIR}:/backup:ro" \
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

# --- decrypt the dump if needed (Phase F8.5 Part 5) -----------------------
if [[ "${IS_ENCRYPTED}" == "1" ]]; then
  echo "[verify] decrypting $(basename "${LATEST_DB}")"
  PLAINTEXT_DUMP="$(mktemp -t pharmy-verify-XXXXXX.sql.gz)"
  if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
       -in "${LATEST_DB}" -out "${PLAINTEXT_DUMP}" \
       -pass "file:${ENCRYPTION_KEY}" 2>/dev/null; then
    echo "ERROR: decrypt FAILED (key mismatch or corrupted archive)" >&2
    exit 5
  fi
  DUMP_IN_CONTAINER="/backup/$(basename "${PLAINTEXT_DUMP}")"
  # Make the decrypted dump visible to the container by copying it into
  # the bind-mounted backup directory; the cleanup trap will shred it.
  cp "${PLAINTEXT_DUMP}" "${BACKUP_DIR}/$(basename "${PLAINTEXT_DUMP}")"
  PLAINTEXT_DUMP="${BACKUP_DIR}/$(basename "${PLAINTEXT_DUMP}")"
else
  DUMP_IN_CONTAINER="/backup/$(basename "${LATEST_DB}")"
fi

# --- restore the dump into the verify DB ---------------------------------
echo "[verify] restoring $(basename "${LATEST_DB}")"
if ! gunzip -c "${DUMP_IN_CONTAINER}" | docker exec -i "${VERIFY_CONTAINER}" \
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
