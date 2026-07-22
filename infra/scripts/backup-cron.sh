#!/usr/bin/env bash
# Pharmy — daily backup entrypoint (Phase F8.9).
#
# This script is run by the cron daemon inside the `backup` service. It
# delegates to backend/scripts/backup.sh, which knows how to dump the
# database and the uploads volume. We add:
#   * a healthcheck file (so docker compose can verify the last backup
#     completed)
#   * a log line that the alerting stack scrapes (Phase F8.14)
#   * a retention sweep that runs AFTER the backup, not before
#
# Runs hourly by default; cadence is set by BACKUP_SCHEDULE in .env.
#   See ./infra/scripts/backup-cron.sh for the cron-only entrypoint.

set -euo pipefail

LOG="/var/log/backup.log"
ALERT_LOG="/var/log/backup.alert.jsonl"
BACKUP_STORAGE="/backups"
TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"

echo "[$(date -Iseconds)] backup: starting (retention=${RETENTION_DAYS}d)"

# --- run the real backup -------------------------------------------------
if ! /usr/local/bin/backup.sh >> "${LOG}" 2>&1; then
  echo "[$(date -Iseconds)] backup: FAILED" >> "${LOG}"
  # Emit a structured alert (the alert-manager stack reads this file).
  printf '{"level":"error","event":"backup_failed","ts":"%s","host":"%s"}\n' \
    "$(date -Iseconds)" \
    "$(hostname)" >> "${ALERT_LOG}"
  exit 1
fi

# --- verify the latest backup's manifest ---------------------------------
# The latest DB+UPLOADS pair is the most recent by mtime. Phase F8.5 Part 5
# stores both as .sql.gz.enc / .tar.gz.enc (AES-256-CBC encrypted).
LATEST_DB="$(ls -1t "${BACKUP_STORAGE}"/pharmy-DB-*.sql.gz.enc 2>/dev/null | head -1 || true)"
LATEST_UPLOADS="$(ls -1t "${BACKUP_STORAGE}"/pharmy-UPLOADS-*.tar.gz.enc 2>/dev/null | head -1 || true)"
LATEST_MANIFEST="$(ls -1t "${BACKUP_STORAGE}"/pharmy-MANIFEST-*.sha256 2>/dev/null | head -1 || true)"

if [[ -z "${LATEST_DB}" || -z "${LATEST_UPLOADS}" || -z "${LATEST_MANIFEST}" ]]; then
  echo "[$(date -Iseconds)] backup: produced files but cannot find latest; failing" >> "${LOG}"
  printf '{"level":"error","event":"backup_files_missing","ts":"%s","host":"%s"}\n' \
    "$(date -Iseconds)" \
    "$(hostname)" >> "${ALERT_LOG}"
  exit 1
fi

# --- verify SHA256 manifest ----------------------------------------------
if ! (cd "${BACKUP_STORAGE}" && sha256sum -c "$(basename "${LATEST_MANIFEST}")") >> "${LOG}" 2>&1; then
  echo "[$(date -Iseconds)] backup: SHA256 verification FAILED" >> "${LOG}"
  printf '{"level":"error","event":"backup_corrupted","ts":"%s","host":"%s"}\n' \
    "$(date -Iseconds)" \
    "$(hostname)" >> "${ALERT_LOG}"
  exit 1
fi

# --- Phase F8.5 Part 5: verify the encryption key actually decrypts -------
# SHA256 catches transport corruption but not "the operator rotated the
# key and lost the old one". A round-trip decrypt to /dev/null proves
# the on-disk artifact + the key still match. Cost: one PBKDF2 derivation
# (a few seconds); worth it.
if [[ -f /run/secrets/backup_encryption_key ]]; then
  if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
       -in "${LATEST_DB}" -out /dev/null \
       -pass file:/run/secrets/backup_encryption_key 2>/dev/null; then
    echo "[$(date -Iseconds)] backup: decrypt FAILED — key mismatch or corrupted DB archive" >> "${LOG}"
    printf '{"level":"error","event":"backup_decrypt_failed","ts":"%s","host":"%s"}\n' \
      "$(date -Iseconds)" \
      "$(hostname)" >> "${ALERT_LOG}"
    exit 1
  fi
fi

# --- touch healthcheck file -----------------------------------------------
# docker compose's healthcheck verifies this file exists.
touch "${BACKUP_STORAGE}/.last-success"
echo "[$(date -Iseconds)] backup: SUCCESS ($(du -h "${LATEST_DB}" | cut -f1) DB, $(du -h "${LATEST_UPLOADS}" | cut -f1) uploads)" >> "${LOG}"

# --- retention sweep -----------------------------------------------------
# P0-2 + P1-12 fix: backups created with PRE_MIGRATION_TAG carry a `pre-`
# infix in their name. These are rollback targets for failed migrations and
# are exempt from the regular retention prune (their retention is governed
# by PRE_MIGRATION_RETENTION_DAYS, default 30 — a regression discovered up
# to a month after a deploy can still be rolled back).
PRE_MIGRATION_RETENTION_DAYS="${PRE_MIGRATION_RETENTION_DAYS:-30}"
find "${BACKUP_STORAGE}" -name 'pharmy-DB-*.sql.gz*' ! -name '*pre-*' -mtime "+${RETENTION_DAYS}" -delete
find "${BACKUP_STORAGE}" -name 'pharmy-UPLOADS-*.tar.gz*' ! -name '*pre-*' -mtime "+${RETENTION_DAYS}" -delete
find "${BACKUP_STORAGE}" -name 'pharmy-MANIFEST-*.sha256' ! -name '*pre-*' -mtime "+${RETENTION_DAYS}" -delete
if [[ "${PRE_MIGRATION_RETENTION_DAYS}" -gt 0 ]]; then
  find "${BACKUP_STORAGE}" -name 'pharmy-DB-*.sql.gz*pre-*' -mtime "+${PRE_MIGRATION_RETENTION_DAYS}" -delete
  find "${BACKUP_STORAGE}" -name 'pharmy-UPLOADS-*.tar.gz*pre-*' -mtime "+${PRE_MIGRATION_RETENTION_DAYS}" -delete
  find "${BACKUP_STORAGE}" -name 'pharmy-MANIFEST-*pre-*.sha256' -mtime "+${PRE_MIGRATION_RETENTION_DAYS}" -delete
fi
