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

# Reload nginx in the frontend container. The compose service name is fixed.
if docker ps --format '{{.Names}}' | grep -q '^pharmy-frontend-1$'; then
  docker exec pharmy-frontend-1 nginx -s reload
else
  echo "[certbot-hook] frontend container not running — cert renewed but nginx not reloaded"
fi
