#!/bin/sh
# Pharmy backend entrypoint shim (Phase F9.2 — production secret plumbing).
#
# WHY THIS EXISTS
#   docker-compose.production.yml mounts the DB/Redis passwords and the JWT
#   signing key as Docker secrets under /run/secrets/. The FastAPI Settings
#   class expects the resolved values directly:
#     - DATABASE_URL (full SQLAlchemy URL, password inline)
#     - REDIS_URL    (full Redis URL, password inline)
#     - JWT_SECRET_KEY (the raw key material)
#   Docker Compose does NOT expand ``$(cat ...)`` in the ``environment:``
#   mapping — that substitution only works inside a shell. Without this
#   shim the backend would boot with the LITERAL string
#   ``$(cat /run/secrets/postgres_password)`` as the DB password and fail to
#   connect, and JWT_SECRET_KEY would be unset (pydantic-settings raises).
#
# WHAT IT DOES
#   1. Reads each secret file (trimmed of trailing newline).
#   2. Exports DATABASE_URL / REDIS_URL / JWT_SECRET_KEY into the process
#      environment so pydantic-settings picks them up.
#   3. Fails fast (exit 1) if any required secret file is missing or empty —
#      better a clean restart-loop than a silent misconfiguration.
#   4. execs the original CMD (uvicorn / migrate), replacing PID-behind-tini
#      so signals propagate correctly.
#
# This file is copied into the backend image at /usr/local/bin/ (see
# backend/Dockerfile) and wired as the container ENTRYPOINT.
set -eu

require_secret() {
    path="$1"
    name="$2"
    if [ ! -s "$path" ]; then
        echo "entrypoint-backend: required secret '$name' missing or empty at $path" >&2
        exit 1
    fi
}

# Build the resolved env values from the secret files. ``printf %s`` avoids
# adding a trailing newline; ``cat`` already strips nothing, so we trim with
# a command substitution (which drops trailing newlines).
PG_USER="${POSTGRES_USER:-pharmy}"
PG_DB="${POSTGRES_DB:-pharmy}"

require_secret /run/secrets/postgres_password POSTGRES_PASSWORD
require_secret /run/secrets/redis_password    REDIS_PASSWORD
require_secret /run/secrets/jwt_secret        JWT_SECRET_KEY

PG_PASS="$(cat /run/secrets/postgres_password)"
RD_PASS="$(cat /run/secrets/redis_password)"
JWT_KEY="$(cat /run/secrets/jwt_secret)"

# Export for pydantic-settings. URL-encode safety: these are compose-managed
# secrets; if a password contains URL-special characters it must be percent-
# encoded in .env.secrets (documented in DEPLOYMENT).
export DATABASE_URL="postgresql+psycopg://${PG_USER}:${PG_PASS}@postgres:5432/${PG_DB}"
export REDIS_URL="redis://:${RD_PASS}@redis:6379/0"
export JWT_SECRET_KEY="$JWT_KEY"

# Hand off to the original CMD (tini is PID 1; this exec is PID-behind-tini).
exec "$@"
