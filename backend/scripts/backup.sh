#!/usr/bin/env bash
# Pharmy API — backup (Phase 12 O7).
#
# Produces TWO artifacts under BACKUP_DIR:
#   pharmy-DB-<ts>.sql.gz      — compressed pg_dump of the database
#   pharmy-UPLOADS-<ts>.tar.gz — the uploads directory tree
#
# Plus a SHA256 manifest so a restore can verify integrity.
#
# RPO: run this from cron at the cadence you can afford to lose. With an
# hourly cron, RPO <= 1 hour (you lose at most the last hour of writes).
# RTO: ~5-15 minutes for a full restore (see restore.sh), depending on backup
# size. See scripts/BACKUP.md for the documented procedure.
#
# Usage:
#   ./scripts/backup.sh                      # uses .env for DB creds
#   BACKUP_DIR=/mnt/backups ./scripts/backup.sh
#
# Exit codes: 0 success, non-zero on any failure (cron will mail it).

set -euo pipefail

# --- locate project root (script is in <root>/scripts/) ---
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/.." && pwd)"

# --- config (env-overridable) ---
BACKUP_DIR="${BACKUP_DIR:-${ROOT_DIR}/backups}"
UPLOADS_DIR="${UPLOADS_DIR:-${ROOT_DIR}/uploads}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"

# --- load .env for DB credentials if present (do not fail if missing) ---
if [[ -f "${ROOT_DIR}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${ROOT_DIR}/.env"
  set +a
fi

DB_URL="${DATABASE_URL:?DATABASE_URL must be set (in .env or env)}"
mkdir -p "${BACKUP_DIR}"

DB_FILE="${BACKUP_DIR}/pharmy-DB-${TIMESTAMP}.sql.gz"
UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TIMESTAMP}.tar.gz"
MANIFEST="${BACKUP_DIR}/pharmy-MANIFEST-${TIMESTAMP}.sha256"

echo "[backup] DB -> ${DB_FILE}"
echo "[backup] UPLOADS -> ${UPLOADS_FILE}"

# --- DB: pg_dump piped through gzip. The custom -Fc format is more flexible,
#     but plain SQL gzipped is human-inspectable and restores with psql.
#     pg_dump is run with --no-owner so a restore onto a different role works.
pg_dump --no-owner --clean --if-exists "${DB_URL}" | gzip -9 > "${DB_FILE}"

# --- UPLOADS: tar+gzip the uploads tree. Skip if the dir is empty/missing. ---
if [[ -d "${UPLOADS_DIR}" ]]; then
  tar -C "${UPLOADS_DIR}" -czf "${UPLOADS_FILE}" .
else
  echo "[backup] WARNING: uploads dir ${UPLOADS_DIR} missing — empty archive created"
  tar -czf "${UPLOADS_FILE}" -T /dev/null
fi

# --- integrity manifest ---
{
  sha256sum "${DB_FILE}"
  sha256sum "${UPLOADS_FILE}"
} > "${MANIFEST}"

# --- retention: prune backups older than RETENTION_DAYS ---
if [[ "${RETENTION_DAYS}" -gt 0 ]]; then
  echo "[backup] pruning backups older than ${RETENTION_DAYS} days"
  find "${BACKUP_DIR}" -name 'pharmy-*-*.gz' -mtime "+${RETENTION_DAYS}" -delete
  find "${BACKUP_DIR}" -name 'pharmy-MANIFEST-*.sha256' -mtime "+${RETENTION_DAYS}" -delete
fi

echo "[backup] done. manifest:"
cat "${MANIFEST}"
