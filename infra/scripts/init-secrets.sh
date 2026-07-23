#!/usr/bin/env bash
# Pharmy — bootstrap Docker secrets from a .env.secrets file (Phase F8.4).
#
# Reads the KEY=VALUE lines from .env.secrets and writes each value to a file
# under infra/secrets/. The compose stack mounts those files as
# /run/secrets/<name> in the containers that need them.
#
# Required keys in .env.secrets:
#   POSTGRES_PASSWORD
#   REDIS_PASSWORD
#   JWT_SECRET_KEY
#
# Usage:
#   cp .env.secrets.example .env.secrets
#   # fill in real values
#   ./infra/scripts/init-secrets.sh
#
# Re-running is safe — existing files are overwritten. To rotate, edit
# .env.secrets, re-run, then `docker compose -f docker-compose.production.yml
# up -d` to pick up the new values.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
SECRETS_DIR="${ROOT_DIR}/infra/secrets"
ENV_SECRETS="${ROOT_DIR}/.env.secrets"

# --- preflight ------------------------------------------------------------
if [[ ! -f "${ENV_SECRETS}" ]]; then
  cat >&2 <<EOF
ERROR: ${ENV_SECRETS} does not exist.
Copy .env.secrets.example to .env.secrets and fill in real values, then
re-run this script.
EOF
  exit 1
fi

mkdir -p "${SECRETS_DIR}"
chmod 700 "${SECRETS_DIR}"

# --- load values from .env.secrets ---------------------------------------
# Use a temp .env loader that does NOT export the values into the parent
# shell environment (they should only exist as file contents).
declare -A REQUIRED=(
  ["postgres_password"]="POSTGRES_PASSWORD"
  ["redis_password"]="REDIS_PASSWORD"
  ["jwt_secret"]="JWT_SECRET_KEY"
)

declare -A KV=()
while IFS='=' read -r k v; do
  # skip comments and blank lines
  [[ -z "${k}" || "${k}" =~ ^[[:space:]]*# ]] && continue
  # strip optional surrounding quotes
  v="${v%\"}"; v="${v#\"}"
  v="${v%\'}"; v="${v#\'}"
  KV["${k}"]="${v}"
done < "${ENV_SECRETS}"

# --- write each secret to a file -----------------------------------------
for filename in "${!REQUIRED[@]}"; do
  env_key="${REQUIRED[${filename}]}"
  value="${KV[${env_key}]:-}"
  if [[ -z "${value}" ]]; then
    echo "ERROR: required key ${env_key} is missing in ${ENV_SECRETS}" >&2
    exit 2
  fi
  # Reject obvious placeholders.
  case "${value}" in
    change_me|changeme|secret|your-secret-key|REPLACE_ME|"" )
      echo "ERROR: ${env_key} is set to an obvious placeholder; refusing to write." >&2
      exit 3
      ;;
  esac
  out="${SECRETS_DIR}/${filename}.txt"
  printf '%s' "${value}" > "${out}"
  chmod 600 "${out}"
  echo "[init-secrets] wrote ${out} (mode 600)"
done

# --- write pgpass file ----------------------------------------------------
# pgpass is the libpq-style credential file used by the backup container
# (and any future one-shot scripts). Format:
#   hostname:port:database:username:password
PGPASS_PATH="${SECRETS_DIR}/pgpass.txt"
{
  printf '%s:%s:%s:%s:%s\n' \
    "${KV[POSTGRES_HOST]:-postgres}" \
    "${KV[POSTGRES_PORT]:-5432}" \
    "${KV[POSTGRES_DB]:-pharmy}" \
    "${KV[POSTGRES_USER]:-pharmy}" \
    "${KV[POSTGRES_PASSWORD]:-}"
} > "${PGPASS_PATH}"
chmod 600 "${PGPASS_PATH}"
echo "[init-secrets] wrote ${PGPASS_PATH} (mode 600)"

# --- write backup encryption key (Phase F8.5 Part 5) ----------------------
# AES-256 key for the at-rest encryption of DB + uploads backups. The key
# is a 32-byte random value, written directly to a file (NOT base64-decoded
# from .env.secrets — random bytes cannot be safely placed in a .env file).
# On first run we generate and persist the key; subsequent runs reuse the
# existing key so backups remain decryptable across rotations.
BACKUP_KEY_PATH="${SECRETS_DIR}/backup_encryption_key"
if [[ ! -s "${BACKUP_KEY_PATH}" ]]; then
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -out "${BACKUP_KEY_PATH}" 32
  else
    # Fallback: read from urandom. Sufficient for a 32-byte key.
    dd if=/dev/urandom of="${BACKUP_KEY_PATH}" bs=32 count=1 status=none
  fi
  chmod 600 "${BACKUP_KEY_PATH}"
  echo "[init-secrets] wrote ${BACKUP_KEY_PATH} (mode 600, 32 bytes random)"
else
  echo "[init-secrets] reusing existing ${BACKUP_KEY_PATH} (mode 600)"
fi

echo "[init-secrets] done. ${SECRETS_DIR} contains the files referenced by the compose stack."
