#!/usr/bin/env bash
# resolve-digests.sh — Phase F9 Part 6
#
# Resolves Docker image tags to SHA256 digests and pins them in
# docker-compose.production.yml.  Run this script weekly (or after
# any base-image security advisory that affects a pinned tag).
#
# This script reads the image references from the compose file,
# pulls each one, extracts its digest, and re-writes the image
# lines with the `image:tag@sha256:...` form.
#
# Usage:
#   cd "$REPO_ROOT"
#   bash infra/scripts/resolve-digests.sh
#
# Requirements: docker, bash, sed, grep, cut.
# Must be run on a machine with Docker Engine available.
# The compose file is modified IN PLACE — commit the result.

set -euo pipefail

COMPOSE_FILE="${1:-docker-compose.production.yml}"

if [ ! -f "$COMPOSE_FILE" ]; then
  echo "ERROR: compose file not found: $COMPOSE_FILE"
  exit 1
fi

IMAGES_TO_PIN=(
  "postgres:16-alpine"
  "redis:7.2-alpine"
  "certbot/certbot:v2.1.0"
  "oliver006/redis_exporter:v1.87.0"
)

for tag_spec in "${IMAGES_TO_PIN[@]}"; do
  echo "Resolving $tag_spec ..."
  docker pull "$tag_spec" >/dev/null 2>&1 || {
    echo "  WARNING: could not pull $tag_spec — skipping"
    continue
  }

  digest="$(docker image inspect "$tag_spec" \
    --format '{{index .RepoDigests 0}}' 2>/dev/null || true)"

  if [ -z "$digest" ]; then
    echo "  WARNING: no digest for $tag_spec — skipping"
    continue
  fi

  # digest looks like "docker.io/library/postgres@sha256:abc..."
  repo="${tag_spec%%:*}"
  # Replace the matching image line with the pinned reference.
  sed -i "s|^    image: ${repo}:.*$|    image: ${digest}|" "$COMPOSE_FILE"
  echo "  -> pinned to $digest"
done

echo "Done.  Review the diff before committing:"
echo "  git diff $COMPOSE_FILE"
