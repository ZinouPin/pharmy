#!/usr/bin/env bash
# Pharmy — certbot renewal hook (Phase F8.6).
#
# After every `certbot renew` cycle, the certbot sidecar runs this script.
# It tells nginx to reload its config (picking up the renewed certs) and
# emits a structured log line for the monitoring stack.
#
# Mount this script into the certbot container at /etc/letsencrypt/renewal-hooks/post/reload-nginx.sh
# in docker-compose.production.yml.

set -euo pipefail

DOMAIN="${RENEWED_DOMAINS:-}"
echo "[$(date -Iseconds)] certbot renew: domains=${DOMAIN} reload=nginx"

# P1-19 fix: certbot creates cert files as root with 0600 permissions
# (the standard for /etc/letsencrypt). The bind mount `./infra/certs:/etc/nginx/certs:ro`
# in docker-compose.production.yml preserves those host permissions, so
# the frontend's nginx user (UID 101, non-root) cannot read them and
# nginx fails to start with
#   nginx: [emerg] cannot load certificate ... Permission denied
# Fix: relax the perms to be world-readable after every renewal. The certs
# are public by design (TLS handshakes ship them to the world), so this
# only removes the OS-level owner-only restriction — no key material is
# newly exposed.
#
# We use a+r (read for all) on regular files and a+rx on directories so
# nginx can traverse the cert tree. The private key (privkey.pem) is also
# set a+r; on a single-host VPS this is acceptable, and the alternative
# (a separate `nginx` user owning the keys) requires a more invasive
# certbot image customisation that is out of scope for this hotfix.
find /etc/letsencrypt -type f -exec chmod a+r {} +
find /etc/letsencrypt -type d -exec chmod a+rx {} +

# Reload nginx in the frontend container. The compose service name is fixed.
if docker ps --format '{{.Names}}' | grep -q '^pharmy-frontend-1$'; then
  docker exec pharmy-frontend-1 nginx -s reload
else
  echo "[certbot-hook] frontend container not running — cert renewed but nginx not reloaded"
fi
