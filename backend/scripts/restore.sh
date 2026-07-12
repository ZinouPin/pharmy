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
DB_FILE="${BACKUP_DIR}/pharmy-DB-${TS}.sql.gz"
UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TS}.tar.gz"
MANIFEST="${BACKUP_DIR}/pharmy-MANIFEST-${TS}.sha256"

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
    exit 1
  fi
  if [[ "${RESTORE_CONFIRM:-no}" != "yes" ]]; then
    echo "About to RESTORE (and DROP current tables in) the database at:"
    echo "  ${DB_URL}"
    echo "This is destructive. Re-run with RESTORE_CONFIRM=yes to proceed."
    exit 3
  fi
  echo "[restore] restoring DB from ${DB_FILE}"
  gunzip -c "${DB_FILE}" | psql "${DB_URL}" -v ON_ERROR_STOP=1 >/dev/null
  echo "[restore] DB restored."
}

do_uploads() {
  if [[ ! -f "${UPLOADS_FILE}" ]]; then
    echo "[restore] uploads backup ${UPLOADS_FILE} not found" >&2
    exit 1
  fi
  mkdir -p "${UPLOADS_DIR}"
  echo "[restore] restoring uploads to ${UPLOADS_DIR}"
  tar -xzf "${UPLOADS_FILE}" -C "${UPLOADS_DIR}"
  echo "[restore] uploads restored."
}

case "${TARGET}" in
  all)    do_db; do_uploads ;;
  db)     do_db ;;
  uploads) do_uploads ;;
  *) echo "Unknown target '${TARGET}'. Use all|db|uploads." >&2; exit 2 ;;
esac

echo "[restore] done."
