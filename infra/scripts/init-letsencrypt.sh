#!/usr/bin/env bash
# Pharmy — first-time Let's Encrypt certificate issuance (Phase F8.6).
#
# Issues a real (non-staging) cert for the configured domain using the
# webroot challenge. The certbot container in the compose stack writes
# the certs to ./infra/certs/live/<domain>/fullchain.pem + privkey.pem
# and the nginx config points at those files.
#
# Prerequisite:
#   * DNS A record for PUBLIC_DOMAIN points at this host
#   * Port 80 is reachable from the internet
#   * The compose stack is NOT YET running (otherwise port 80 is bound by nginx)
#
# Usage:
#   ./infra/scripts/init-letsencrypt.sh <email>
#   # e.g. ./infra/scripts/init-letsencrypt.sh ops@example.com
#
# The script will:
#   1. Boot a temporary certbot container with standalone mode
#   2. Issue a cert for the domain
#   3. Persist it under infra/certs/
#   4. Print a reminder to bring up the full stack

set -euo pipefail

if [[ "$#" -lt 1 ]]; then
  echo "Usage: $0 <letsencrypt-email>" >&2
  exit 1
fi
EMAIL="$1"

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "${SCRIPT_DIR}/../.." && pwd)"
CERTS_DIR="${ROOT_DIR}/infra/certs"
WWW_DIR="${ROOT_DIR}/infra/certbot/www"
mkdir -p "${CERTS_DIR}" "${WWW_DIR}"

# Read the domain from .env.production (fall back to .env, then to a sane
# default if neither exists).
DOMAIN=""
for envfile in .env.production .env .env.local; do
  if [[ -f "${ROOT_DIR}/${envfile}" ]]; then
    DOMAIN="$(grep -E '^PUBLIC_DOMAIN=' "${ROOT_DIR}/${envfile}" | head -1 | cut -d= -f2- | tr -d '[:space:]')"
    if [[ -n "${DOMAIN}" ]]; then
      break
    fi
  fi
done
if [[ -z "${DOMAIN}" ]]; then
  echo "ERROR: PUBLIC_DOMAIN is not set in .env.production/.env/.env.local" >&2
  exit 2
fi

# Standalone certbot: stops any service on port 80, runs certbot in a
# one-shot container, and leaves the cert on disk. The compose stack
# starts AFTER this succeeds.
echo "[letsencrypt] requesting cert for ${DOMAIN} (${EMAIL})"

docker run --rm \
  -v "${CERTS_DIR}:/etc/letsencrypt:rw" \
  -v "${WWW_DIR}:/var/www/certbot:rw" \
  certbot/certbot:latest certonly \
    --webroot \
    --webroot-path /var/www/certbot \
    --domain "${DOMAIN}" \
    --email "${EMAIL}" \
    --agree-tos \
    --no-eff-email \
    --rsa-key-size 4096

echo
echo "[letsencrypt] cert issued. Files:"
ls -la "${CERTS_DIR}/live/${DOMAIN}/" 2>&1 || true
echo
echo "Next: docker compose -f docker-compose.production.yml up -d"
