#!/usr/bin/env bash
# P1-13 fix: postgres-exporter's DATA_SOURCE_NAME was previously built
# via shell interpolation of ${POSTGRES_EXPORTER_PASSWORD} into a cleartext
# env var — readable by any process with `/proc/<pid>/environ` access
# (or `docker inspect`). This entrypoint reads the password from a
# Docker secret file (the same one the backend uses for its DB URL) and
# constructs the DSN at container start, never exposing the password as
# an env var.
set -euo pipefail

PG_HOST="${POSTGRES_HOST:-postgres}"
PG_PORT="${POSTGRES_PORT:-5432}"
PG_USER="${POSTGRES_USER:-pharmy}"
PG_DB="${POSTGRES_DB:-pharmy}"
PG_SECRET="${POSTGRES_EXPORTER_PASSWORD_FILE:-/run/secrets/postgres_exporter_password}"

if [[ ! -s "${PG_SECRET}" ]]; then
  # Fall back to the backend's shared postgres_password secret. The
  # exporter needs read-only access which the same password grants.
  if [[ -s /run/secrets/postgres_password ]]; then
    PG_SECRET="/run/secrets/postgres_password"
  else
    echo "[postgres-exporter] ERROR: no DB password secret at ${PG_SECRET} or /run/secrets/postgres_password" >&2
    exit 1
  fi
fi

PG_PASS="$(tr -d '[:space:]' < "${PG_SECRET}")"

# percent-encode any URL-special characters in the password so the DSN
# is well-formed. Base64/openssl output commonly contains +/= which would
# otherwise be misread by the PG driver.
PG_PASS_ENC="$(printf '%s' "${PG_PASS}" | python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.stdin.read(), safe=""), end="")' 2>/dev/null || printf '%s' "${PG_PASS}")"

export DATA_SOURCE_NAME="postgresql://${PG_USER}:${PG_PASS_ENC}@${PG_HOST}:${PG_PORT}/${PG_DB}?sslmode=disable"
unset PG_PASS PG_PASS_ENC

exec postgres_exporter "$@"
