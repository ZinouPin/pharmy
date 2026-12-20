#!/usr/bin/env bash
# Pharmy API — restore (Phase 12 O7).
#
# Restores a backup produced by scripts/backup.sh. Two steps, both optional
# so you can restore DB-only or uploads-only:
#
#   1. Verify the SHA256 manifest (fail-fast on corruption).
#   2. Restore the database (gunzip | psql). The dump used --clean --if-exists,
#      so existing tables are dropped before recreation.
#   3. Restore the uploads tree (tar -x).
#
# RTO: ~5-15 min depending on backup size. The DB restore is the slow part.
# See scripts/BACKUP.md for the full procedure & safety notes.
#
# Usage:
#   ./scripts/restore.sh <timestamp>            # restore both DB + uploads
#   ./scripts/restore.sh <timestamp> db         # DB only
#   ./scripts/restore.sh <timestamp> uploads    # uploads only
#
# The <timestamp> is the suffix on the backup files, e.g. 20260621T120000Z.
# WARNING: DB restore is DESTRUCTIVE — it drops current tables. The script
# confirms interactively unless RESTORE_CONFIRM=yes is exported (for cron/CI).

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
UPLOADS_DIR="${UPLOADS_DIR:-${ROOT_DIR}/uploads}"

if [[ "$#" -lt 1 ]]; then
  echo "Usage: $0 <timestamp> [db|uploads]" >&2
  exit 2
fi
TS="$1"
TARGET="${2:-all}"

if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

DB_URL="${DATABASE_URL:?DATABASE_URL must be set (in .env or env)}"

# P0-5 fix: backups are encrypted by default (Phase F8.5 Part 5).
# Resolve the actual filename by preferring .enc, then plaintext, so the
# script works against the current backup.sh output AND any legacy plaintext
# snapshot a vendor may have requested via BACKUP_PLAINTEXT=1.
DB_FILE_ENC="${BACKUP_DIR}/pharmy-DB-${TS}.sql.gz.enc"
DB_FILE_PLAIN="${BACKUP_DIR}/pharmy-DB-${TS}.sql.gz"
UPLOADS_FILE_ENC="${BACKUP_DIR}/pharmy-UPLOADS-${TS}.tar.gz.enc"
UPLOADS_FILE_PLAIN="${BACKUP_DIR}/pharmy-UPLOADS-${TS}.tar.gz"
MANIFEST="${BACKUP_DIR}/pharmy-MANIFEST-${TS}.sha256"

if [[ -f "${DB_FILE_ENC}" ]]; then
  DB_FILE="${DB_FILE_ENC}"
elif [[ -f "${DB_FILE_PLAIN}" ]]; then
  DB_FILE="${DB_FILE_PLAIN}"
else
  DB_FILE="${DB_FILE_ENC}"  # for the "not found" error below
fi
if [[ -f "${UPLOADS_FILE_ENC}" ]]; then
  UPLOADS_FILE="${UPLOADS_FILE_ENC}"
else
  UPLOADS_FILE="${UPLOADS_FILE_PLAIN}"
fi

# Encryption key: prefer the Docker secret mount, fall back to the file
# layout init-secrets.sh creates for local dev. Only needed for .enc files.
ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-/run/secrets/backup_encryption_key}"
if [[ ! -s "${ENCRYPTION_KEY}" && -s "${ROOT_DIR}/infra/secrets/backup_encryption_key" ]]; then
  ENCRYPTION_KEY="${ROOT_DIR}/infra/secrets/backup_encryption_key"
fi

# --- manifest verification (integrity gate before touching data) ---
if [[ -f "${MANIFEST}" ]]; then
  echo "[restore] verifying manifest ${MANIFEST}"
  (cd "${BACKUP_DIR}" && sha256sum -c "$(basename "${MANIFEST}")")
else
  echo "[restore] WARNING: no manifest for ${TS} — skipping integrity check" >&2
fi

do_db() {
  if [[ ! -f "${DB_FILE}" ]]; then
    echo "[restore] DB backup ${DB_FILE} not found" >&2
    echo "[restore] looked for ${DB_FILE_ENC} and ${DB_FILE_PLAIN}" >&2
    exit 1
  fi
  if [[ "${RESTORE_CONFIRM:-no}" != "yes" ]]; then
    echo "About to RESTORE (and DROP current tables in) the database at:"
    echo "  ${DB_URL}"
    echo "This is destructive. Re-run with RESTORE_CONFIRM=yes to proceed."
    exit 3
  fi
  echo "[restore] restoring DB from ${DB_FILE}"
  # P0-5 fix: decrypt the .enc archive before piping through gunzip/psql.
  # Plaintext backups (.gz without .enc) skip the openssl step.
  if [[ "${DB_FILE}" == *.enc ]]; then
    if [[ ! -s "${ENCRYPTION_KEY}" ]]; then
      echo "[restore] ERROR: encrypted backup requires BACKUP_ENCRYPTION_KEY" >&2
      echo "[restore] (or ./infra/secrets/backup_encryption_key)" >&2
      exit 1
    fi
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
      -in "${DB_FILE}" \
      -pass "file:${ENCRYPTION_KEY}" \
    | gunzip -c | psql "${DB_URL}" -v ON_ERROR_STOP=1 >/dev/null
  else
    gunzip -c "${DB_FILE}" | psql "${DB_URL}" -v ON_ERROR_STOP=1 >/dev/null
  fi
  echo "[restore] DB restored."
}

do_uploads() {
  if [[ ! -f "${UPLOADS_FILE}" ]]; then
    echo "[restore] uploads backup ${UPLOADS_FILE} not found" >&2
    exit 1
  fi
  mkdir -p "${UPLOADS_DIR}"
  echo "[restore] restoring uploads to ${UPLOADS_DIR}"
  # P0-5 fix: decrypt encrypted uploads archives before tar extraction.
  if [[ "${UPLOADS_FILE}" == *.enc ]]; then
    if [[ ! -s "${ENCRYPTION_KEY}" ]]; then
      echo "[restore] ERROR: encrypted uploads require BACKUP_ENCRYPTION_KEY" >&2
      exit 1
    fi
    openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
      -in "${UPLOADS_FILE}" \
      -pass "file:${ENCRYPTION_KEY}" \
    | tar -xz -C "${UPLOADS_DIR}"
  else
    tar -xzf "${UPLOADS_FILE}" -C "${UPLOADS_DIR}"
  fi
  echo "[restore] uploads restored."
}

case "${TARGET}" in
  all)    do_db; do_uploads ;;
  db)     do_db ;;
  uploads) do_uploads ;;
  *) echo "Unknown target '${TARGET}'. Use all|db|uploads." >&2; exit 2 ;;
esac

echo "[restore] done."
