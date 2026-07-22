#!/usr/bin/env bash
# Pharmy — disaster recovery orchestrator (Phase F8.20).
#
# One-shot script that runs the FULL restore procedure: pulls the most
# recent backup off the host, restores both the database and the uploads
# tree, restarts the stack, and verifies that the public health endpoint
# is green.
#
# Usage:
#   sudo ./infra/scripts/disaster-recovery.sh
#   # or, to use a specific backup:
#   sudo BACKUP_TIMESTAMP=20260115T030000Z ./infra/scripts/disaster-recovery.sh
#
# Exit codes:
#   0  recovery successful
#   1  preflight failed
#   2  DB restore failed
#   3  uploads restore failed
#   4  stack restart failed
#   5  health check failed
#
# This script is the one to keep in a runbook under the operator's pillow.

set -euo pipefail

if [[ $EUID -ne 0 ]]; then
  echo "ERROR: must run as root (use sudo)" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
COMPOSE_FILE="${ROOT_DIR}/docker-compose.production.yml"

# P0-5 fix: the encryption key is mandatory for the encrypted backups
# produced since Phase F8.5 Part 5. Without it the restore below cannot
# decrypt the dump.
ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-/run/secrets/backup_encryption_key}"
if [[ ! -s "${ENCRYPTION_KEY}" && -s "${ROOT_DIR}/infra/secrets/backup_encryption_key" ]]; then
  ENCRYPTION_KEY="${ROOT_DIR}/infra/secrets/backup_encryption_key"
fi

echo "==============================================="
echo " Pharmy Disaster Recovery"
echo " Time:        $(date -Iseconds)"
echo " Backup dir:  ${BACKUP_DIR}"
echo " Compose:     ${COMPOSE_FILE}"
echo "==============================================="

# --- preflight -----------------------------------------------------------
echo
echo "[1/6] preflight"
if [[ ! -d "${BACKUP_DIR}" ]]; then
  echo "ERROR: backup dir ${BACKUP_DIR} does not exist" >&2
  exit 1
fi
if [[ ! -f "${COMPOSE_FILE}" ]]; then
  echo "ERROR: compose file ${COMPOSE_FILE} missing" >&2
  exit 1
fi
if ! command -v docker >/dev/null; then
  echo "ERROR: docker not installed" >&2
  exit 1
fi
if ! docker compose -f "${COMPOSE_FILE}" ps >/dev/null 2>&1; then
  echo "ERROR: compose stack is not reachable" >&2
  exit 1
fi
echo "  preflight OK"

# --- pick the backup -----------------------------------------------------
echo
echo "[2/6] selecting backup"
# P0-5 fix: backup.sh produces .sql.gz.enc / .tar.gz.enc by default. The
# previous glob (`pharmy-DB-*.sql.gz` without the trailing `.enc`) found
# nothing, and the script aborted with "no DB backup found". We now prefer
# .enc, fall back to plaintext for legacy snapshots.
if [[ -n "${BACKUP_TIMESTAMP:-}" ]]; then
  TS="${BACKUP_TIMESTAMP}"
  if [[ -f "${BACKUP_DIR}/pharmy-DB-${TS}.sql.gz.enc" ]]; then
    DB_FILE="${BACKUP_DIR}/pharmy-DB-${TS}.sql.gz.enc"
  else
    DB_FILE="${BACKUP_DIR}/pharmy-DB-${TS}.sql.gz"
  fi
  if [[ -f "${BACKUP_DIR}/pharmy-UPLOADS-${TS}.tar.gz.enc" ]]; then
    UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TS}.tar.gz.enc"
  else
    UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TS}.tar.gz"
  fi
else
  DB_FILE="$(ls -1t "${BACKUP_DIR}"/pharmy-DB-*.sql.gz.enc 2>/dev/null | head -1 || true)"
  if [[ -z "${DB_FILE}" ]]; then
    DB_FILE="$(ls -1t "${BACKUP_DIR}"/pharmy-DB-*.sql.gz 2>/dev/null | grep -v '\.enc$' | head -1 || true)"
  fi
  UPLOADS_FILE="$(ls -1t "${BACKUP_DIR}"/pharmy-UPLOADS-*.tar.gz.enc 2>/dev/null | head -1 || true)"
  if [[ -z "${UPLOADS_FILE}" ]]; then
    UPLOADS_FILE="$(ls -1t "${BACKUP_DIR}"/pharmy-UPLOADS-*.tar.gz 2>/dev/null | grep -v '\.enc$' | head -1 || true)"
  fi
fi
if [[ -z "${DB_FILE}" || ! -f "${DB_FILE}" ]]; then
  echo "ERROR: no DB backup found in ${BACKUP_DIR}" >&2
  exit 1
fi
if [[ -z "${UPLOADS_FILE}" || ! -f "${UPLOADS_FILE}" ]]; then
  echo "WARN: no uploads backup found (continuing without uploads)"
fi
echo "  using DB backup:      ${DB_FILE}"
echo "  using uploads backup: ${UPLOADS_FILE:-<none>}"

# P0-5 fix: refuse to continue if the backup is encrypted and the key is
# not present — there is no point dropping the live DB only to fail the
# restore step because we can't decrypt the dump.
if [[ "${DB_FILE}" == *.enc ]]; then
  if [[ ! -s "${ENCRYPTION_KEY}" ]]; then
    echo "ERROR: encrypted DB backup requires BACKUP_ENCRYPTION_KEY" >&2
    echo "       (expected at ${ENCRYPTION_KEY})" >&2
    exit 1
  fi
fi

# --- stop the stack ------------------------------------------------------
echo
echo "[3/6] stopping the stack"
docker compose -f "${COMPOSE_FILE}" stop backend frontend
# Postgres + redis stay up; we're going to write into them.

# --- restore the database ------------------------------------------------
echo
echo "[4/6] restoring database"
# P0-5 fix: production compose names the postgres service `postgres`
# (not `db`, which is the dev-only compose name). Use whichever is up.
PG_SVC="postgres"
if ! docker compose -f "${COMPOSE_FILE}" ps postgres >/dev/null 2>&1; then
  if docker compose -f "${COMPOSE_FILE}" ps db >/dev/null 2>&1; then
    PG_SVC="db"
  fi
fi
# Drop + recreate so we don't carry over incompatible state.
docker compose -f "${COMPOSE_FILE}" exec -T "${PG_SVC}" \
  psql -U "${POSTGRES_USER:-pharmy}" -d postgres -c "DROP DATABASE IF EXISTS pharmy;" >/dev/null
docker compose -f "${COMPOSE_FILE}" exec -T "${PG_SVC}" \
  psql -U "${POSTGRES_USER:-pharmy}" -d postgres -c "CREATE DATABASE pharmy OWNER ${POSTGRES_USER:-pharmy};" >/dev/null

# P0-5 fix: decrypt encrypted backups before piping into psql. Plaintext
# backups skip the openssl step.
restore_db_pipe() {
  if [[ "${DB_FILE}" == *.enc ]]; then
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
      -in "${DB_FILE}" \
      -pass "file:${ENCRYPTION_KEY}"
  else
    gunzip -c "${DB_FILE}"
  fi
}

if ! restore_db_pipe | docker compose -f "${COMPOSE_FILE}" exec -T "${PG_SVC}" \
     psql -U "${POSTGRES_USER:-pharmy}" -d pharmy -v ON_ERROR_STOP=1 >/dev/null 2>&1; then
  echo "ERROR: DB restore failed" >&2
  exit 2
fi
echo "  DB restore OK"

# --- restore the uploads -------------------------------------------------
echo
echo "[5/6] restoring uploads"
if [[ -n "${UPLOADS_FILE}" && -f "${UPLOADS_FILE}" ]]; then
  # The uploads volume is bind-mounted into the backend container at
  # /app/uploads. We exec into the backend (which has tar) to extract.
  # P0-5 fix: decrypt encrypted uploads archives before tar extraction.
  if [[ "${UPLOADS_FILE}" == *.enc ]]; then
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
      -in "${UPLOADS_FILE}" \
      -pass "file:${ENCRYPTION_KEY}" \
    | docker compose -f "${COMPOSE_FILE}" exec -T backend \
        sh -c "rm -rf /app/uploads/* && tar -xz -C /app/uploads"
  else
    docker compose -f "${COMPOSE_FILE}" exec -T backend \
      sh -c "rm -rf /app/uploads/* && tar -xzf - -C /app/uploads" < "${UPLOADS_FILE}"
  fi
  echo "  uploads restore OK"
else
  echo "  (no uploads backup to restore)"
fi

# --- restart the stack ---------------------------------------------------
echo
echo "[6/6] restarting stack"
docker compose -f "${COMPOSE_FILE}" up -d backend frontend
# Wait for backend to be ready.
for i in {1..30}; do
  if curl --silent --fail --max-time 5 "http://127.0.0.1:8000/health/ready" >/dev/null 2>&1; then
    echo "  backend is healthy"
    break
  fi
  echo "  waiting for backend (${i}/30)..."
  sleep 2
done
if ! curl --silent --fail --max-time 5 "http://127.0.0.1:8000/health/ready" >/dev/null 2>&1; then
  echo "ERROR: backend did not become healthy within 60s" >&2
  exit 5
fi

# Final public check (if PUBLIC_DOMAIN is set in the env).
if [[ -n "${PUBLIC_DOMAIN:-}" ]]; then
  echo
  echo "Public health check: https://${PUBLIC_DOMAIN}/health/ready"
  if curl --silent --fail --max-time 10 "https://${PUBLIC_DOMAIN}/health/ready"; then
    echo
    echo "==============================================="
    echo " RECOVERY COMPLETE"
    echo "==============================================="
    exit 0
  else
    echo
    echo "WARNING: public health check failed (private check passed; the cert may not be live yet)" >&2
    exit 5
  fi
fi

echo
echo "==============================================="
echo " RECOVERY COMPLETE (private health OK)"
echo "==============================================="
