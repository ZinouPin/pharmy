#!/usr/bin/env bash
# Pharmy — wait-for-healthy (Phase F8.15 + F8.19).
#
# Polls a compose service's healthcheck status until it is "healthy", or
# the timeout elapses. Exits 0 on healthy, non-zero on timeout. Used by
# the CD pipeline to gate the deploy on the new container being ready.
#
# Usage:
#   ./infra/scripts/wait-for-healthy.sh <service-name> [timeout-seconds]
#
# Example:
#   ./infra/scripts/wait-for-healthy.sh backend 120

set -euo pipefail

SERVICE="${1:?usage: $0 <service-name> [timeout-seconds]}"
TIMEOUT="${2:-120}"
ELAPSED=0
SLEEP=2

while (( ELAPSED < TIMEOUT )); do
  STATUS="$(docker inspect --format='{{.State.Health.Status}}' "$(docker compose -f docker-compose.production.yml ps -q "${SERVICE}" 2>/dev/null | head -1)" 2>/dev/null || echo "unknown")"
  case "${STATUS}" in
    healthy)
      echo "[wait] ${SERVICE} is healthy (${ELAPSED}s)"
      exit 0
      ;;
    unhealthy|dead)
      echo "[wait] ${SERVICE} is ${STATUS} (${ELAPSED}s)" >&2
      ;;
    starting|"")
      echo "[wait] ${SERVICE} is ${STATUS:-no-healthcheck} (${ELAPSED}s)" >&2
      ;;
  esac
  sleep "${SLEEP}"
  ELAPSED=$((ELAPSED + SLEEP))
done

echo "[wait] TIMEOUT waiting for ${SERVICE} to be healthy (${TIMEOUT}s)" >&2
exit 1
