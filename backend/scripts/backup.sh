#!/usr/bin/env bash
# Pharmy API — backup (Phase 12 O7, encrypted in Phase F8.5 Part 5).
#
# Produces TWO artifacts under BACKUP_DIR:
#   pharmy-DB-<ts>.sql.gz.enc      — AES-256-CBC encrypted pg_dump
#   pharmy-UPLOADS-<ts>.tar.gz.enc — AES-256-CBC encrypted uploads tree
#
# Plus a SHA256 manifest so a restore can verify integrity.
#
# Encryption (Phase F8.5 Part 5)
# ------------------------------
# The plaintext pg_dump contains the full database — emails, phone numbers,
# prescription images (paths), audit log, etc. On a VPS, the backup
# directory is the highest-value attack target after the live database.
# We encrypt with AES-256-CBC + PBKDF2 (200k iterations) using a random
# 32-byte key stored in a Docker secret (./infra/secrets/backup_encryption_key).
# The key file itself is mode 600, owned by the backup container's runtime
# user, and is the only thing that can decrypt the artifacts.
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

# Encryption key: prefer the Docker secret mount, fall back to the file
# layout init-secrets.sh creates for local dev. The key file is 32 bytes
# of random data — never reuse a human-supplied passphrase here.
ENCRYPTION_KEY="${BACKUP_ENCRYPTION_KEY:-/run/secrets/backup_encryption_key}"
if [[ ! -s "${ENCRYPTION_KEY}" && -s "${ROOT_DIR}/infra/secrets/backup_encryption_key" ]]; then
  ENCRYPTION_KEY="${ROOT_DIR}/infra/secrets/backup_encryption_key"
fi
if [[ ! -s "${ENCRYPTION_KEY}" ]]; then
  echo "[backup] ERROR: backup encryption key not found at ${ENCRYPTION_KEY}" >&2
  echo "[backup] run ./infra/scripts/init-secrets.sh to generate one." >&2
  exit 1
fi

# Phase F8.5 Part 5: encryption is mandatory. To disable it for a one-off
# unencrypted dump (e.g. handing a sanitised snapshot to a vendor), set
# BACKUP_PLAINTEXT=1 — the script will skip the openssl step and emit the
# raw .sql.gz / .tar.gz alongside the encrypted artifacts.
#
# P0-2 fix: PRE_MIGRATION_TAG, when set, is appended to the filename so the
# rollback glob `pharmy-DB-*pre-*.sql.gz.enc` can find it. The retention
# sweep below has a `! -name '*pre-*'` predicate so these are exempt from
# the regular prune (their retention is governed by
# PRE_MIGRATION_RETENTION_DAYS, default 30).
SUFFIX=""
if [[ -n "${PRE_MIGRATION_TAG:-}" ]]; then
  SUFFIX="${PRE_MIGRATION_TAG}"
fi
if [[ "${BACKUP_PLAINTEXT:-0}" == "1" ]]; then
  DB_FILE="${BACKUP_DIR}/pharmy-DB-${TIMESTAMP}${SUFFIX}.sql.gz"
  UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TIMESTAMP}${SUFFIX}.tar.gz"
  ENC_SUFFIX=""
else
  DB_FILE="${BACKUP_DIR}/pharmy-DB-${TIMESTAMP}${SUFFIX}.sql.gz.enc"
  UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TIMESTAMP}${SUFFIX}.tar.gz.enc"
  PLAINTEXT_DB_FILE="${BACKUP_DIR}/pharmy-DB-${TIMESTAMP}${SUFFIX}.sql.gz"
  PLAINTEXT_UPLOADS_FILE="${BACKUP_DIR}/pharmy-UPLOADS-${TIMESTAMP}${SUFFIX}.tar.gz"
  ENC_SUFFIX=".enc"
fi
MANIFEST="${BACKUP_DIR}/pharmy-MANIFEST-${TIMESTAMP}.sha256"

echo "[backup] DB -> ${DB_FILE}"
echo "[backup] UPLOADS -> ${UPLOADS_FILE}"

# --- DB: pg_dump piped through gzip. The custom -Fc format is more flexible,
#     but plain SQL gzipped is human-inspectable and restores with psql.
#     pg_dump is run with --no-owner so a restore onto a different role works.
pg_dump --no-owner --clean --if-exists "${DB_URL}" | gzip -9 > "${PLAINTEXT_DB_FILE:-${DB_FILE%.enc}}"

# --- UPLOADS: tar+gzip the uploads tree. Skip if the dir is empty/missing. ---
if [[ -d "${UPLOADS_DIR}" ]]; then
  tar -C "${UPLOADS_DIR}" -czf "${PLAINTEXT_UPLOADS_FILE:-${UPLOADS_FILE%.enc}}" .
else
  echo "[backup] WARNING: uploads dir ${UPLOADS_DIR} missing — empty archive created"
  tar -czf "${PLAINTEXT_UPLOADS_FILE:-${UPLOADS_FILE%.enc}}" -T /dev/null
fi

# --- Phase F8.5 Part 5: encrypt both artifacts in place --------------------
# `openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000` produces an OpenSSL
# 1.1+ format compatible with `openssl enc -d`. The -pass file form takes
# the key file as the passphrase (we treat the random 32 bytes as one).
# The plaintext files are securely deleted with `shred` (best-effort on
# copy-on-write filesystems, but the only thing left on disk is the
# encrypted .enc, which cannot be read without the key).
if [[ -n "${ENC_SUFFIX}" ]]; then
  echo "[backup] encrypting DB with AES-256-CBC + PBKDF2 (200k iterations)"
  openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
    -in "${PLAINTEXT_DB_FILE}" -out "${DB_FILE}" \
    -pass "file:${ENCRYPTION_KEY}"
  echo "[backup] encrypting uploads archive"
  openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 \
    -in "${PLAINTEXT_UPLOADS_FILE}" -out "${UPLOADS_FILE}" \
    -pass "file:${ENCRYPTION_KEY}"
  # Securely delete the plaintext. ``shred -u`` is best-effort on
  # copy-on-write / journaled filesystems but raises the bar from
  # "unlink" to "overwrite then unlink".
  if command -v shred >/dev/null 2>&1; then
    shred -u "${PLAINTEXT_DB_FILE}" "${PLAINTEXT_UPLOADS_FILE}"
  else
    rm -f "${PLAINTEXT_DB_FILE}" "${PLAINTEXT_UPLOADS_FILE}"
  fi
fi

# --- integrity manifest (covers the encrypted artifacts) -------------------
{
  sha256sum "${DB_FILE}"
  sha256sum "${UPLOADS_FILE}"
} > "${MANIFEST}"

# --- retention: prune backups older than RETENTION_DAYS --------------------
# P0-2 + P1-12 fix: backups created with PRE_MIGRATION_TAG are exempt from
# the regular prune — they are the rollback target for failed migrations and
# must survive the daily 14-day sweep. Their retention is governed by
# PRE_MIGRATION_RETENTION_DAYS (default 30) so a regression discovered up to
# a month after a deploy can still be rolled back.
PRE_MIGRATION_RETENTION_DAYS="${PRE_MIGRATION_RETENTION_DAYS:-30}"
if [[ "${RETENTION_DAYS}" -gt 0 ]]; then
  echo "[backup] pruning regular backups older than ${RETENTION_DAYS} days"
  find "${BACKUP_DIR}" -name 'pharmy-*-*.gz*' ! -name '*pre-*' -mtime "+${RETENTION_DAYS}" -delete
  find "${BACKUP_DIR}" -name 'pharmy-MANIFEST-*.sha256' ! -name '*pre-*' -mtime "+${RETENTION_DAYS}" -delete
fi
if [[ "${PRE_MIGRATION_RETENTION_DAYS}" -gt 0 ]]; then
  echo "[backup] pruning pre-migration backups older than ${PRE_MIGRATION_RETENTION_DAYS} days"
  find "${BACKUP_DIR}" -name 'pharmy-*-*.gz*pre-*' -mtime "+${PRE_MIGRATION_RETENTION_DAYS}" -delete
  find "${BACKUP_DIR}" -name 'pharmy-MANIFEST-*pre-*.sha256' -mtime "+${PRE_MIGRATION_RETENTION_DAYS}" -delete
fi

echo "[backup] done. manifest:"
cat "${MANIFEST}"
