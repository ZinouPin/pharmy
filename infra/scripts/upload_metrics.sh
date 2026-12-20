#!/usr/bin/env bash
# Pharmy — upload storage metrics collector (Phase F8.6 Part 4).
#
# Emits Prometheus textfile-collector metrics about the uploads
# directory (size, free disk, growth rate) to the file specified by
# $TEXTFILE_COLLECTOR_PATH (default: ./infra/monitoring/textfile/uploads.prom).
# The Prometheus textfile collector (running in docker-compose.monitoring.yml)
# scrapes this file on every poll.
#
# Metrics emitted:
#   pharmy_uploads_dir_bytes  — total size of the uploads directory
#   pharmy_uploads_files       — number of files in the uploads directory
#   pharmy_uploads_free_bytes  — free space on the volume's filesystem
#   pharmy_uploads_used_pct    — used % on the volume's filesystem
#   pharmy_uploads_growth_bytes_per_hour — growth rate (bytes/hour, computed
#                                          from the previous two samples
#                                          written to .prev file in the same
#                                          directory)
#
# Schedule via cron (every 5 minutes) OR via a sidecar container. The
# compose file's `monitoring` stack already includes a node_exporter
# for the raw `node_filesystem_*` metrics; this collector ADDS
# Pharmy-aware semantics (the uploads directory, not the whole volume).
#
# Usage:
#   UPLOAD_DIR=/backups/uploads TEXTFILE_COLLECTOR_PATH=/tmp/uploads.prom \
#     ./infra/scripts/upload_metrics.sh

set -euo pipefail

UPLOAD_DIR="${UPLOAD_DIR:-./uploads}"
TEXTFILE_COLLECTOR_PATH="${TEXTFILE_COLLECTOR_PATH:-./infra/monitoring/textfile/uploads.prom}"
STATE_DIR="${STATE_DIR:-$(dirname "${TEXTFILE_COLLECTOR_PATH}")/state}"
SAMPLE_FILE="${STATE_DIR}/upload_size.last"

mkdir -p "$(dirname "${TEXTFILE_COLLECTOR_PATH}")" "${STATE_DIR}"

# --- 1. Current size + file count ----------------------------------------
if [[ -d "${UPLOAD_DIR}" ]]; then
  # `du -sb` is in 1-byte resolution; we exclude the directory itself
  # (the trailing `.`) so a UPLOAD_DIR with no contents reports 0.
  SIZE_BYTES="$(du -sb "${UPLOAD_DIR}" 2>/dev/null | awk '{print $1}')"
  FILE_COUNT="$(find "${UPLOAD_DIR}" -type f 2>/dev/null | wc -l | tr -d ' ')"
else
  SIZE_BYTES=0
  FILE_COUNT=0
fi

# --- 2. Free disk on the volume ------------------------------------------
# df on the directory's filesystem; strip the header line + keep the
# 4th field (Available bytes). On macOS df uses 512-byte blocks by
# default; we use -k to force 1K blocks and convert to bytes.
if [[ -d "${UPLOAD_DIR}" ]]; then
  FREE_BYTES="$(df -k "${UPLOAD_DIR}" 2>/dev/null | tail -1 | awk '{print $4 * 1024}')"
  TOTAL_BYTES="$(df -k "${UPLOAD_DIR}" 2>/dev/null | tail -1 | awk '{print $2 * 1024}')"
else
  FREE_BYTES=0
  TOTAL_BYTES=0
fi
USED_PCT="$(awk -v f="${FREE_BYTES:-0}" -v t="${TOTAL_BYTES:-0}" \
  'BEGIN { if (t > 0) printf "%.4f", (1 - f/t) * 100; else print "0" }')"

# --- 3. Growth rate from the previous sample -----------------------------
GROWTH_BPH=0
NOW="$(date +%s)"
if [[ -f "${SAMPLE_FILE}" ]]; then
  # File format: "<unix_ts> <size_bytes>"
  read -r PREV_TS PREV_SIZE < "${SAMPLE_FILE}" || PREV_SIZE=0
  if [[ -n "${PREV_TS:-}" && "${PREV_TS}" -gt 0 ]]; then
    ELAPSED=$((NOW - PREV_TS))
    if [[ "${ELAPSED}" -gt 0 ]]; then
      DELTA=$((SIZE_BYTES - PREV_SIZE))
      # Bytes per hour = (delta * 3600) / elapsed_seconds
      GROWTH_BPH="$(awk -v d="${DELTA}" -v e="${ELAPSED}" \
        'BEGIN { printf "%.2f", (d * 3600.0) / e }')"
    fi
  fi
fi

# --- 4. Write the new sample + emit metrics ------------------------------
echo "${NOW} ${SIZE_BYTES}" > "${SAMPLE_FILE}"

cat > "${TEXTFILE_COLLECTOR_PATH}" <<EOF
# HELP pharmy_uploads_dir_bytes Total size of the uploads directory in bytes.
# TYPE pharmy_uploads_dir_bytes gauge
pharmy_uploads_dir_bytes ${SIZE_BYTES}
# HELP pharmy_uploads_files Number of files in the uploads directory.
# TYPE pharmy_uploads_files gauge
pharmy_uploads_files ${FILE_COUNT}
# HELP pharmy_uploads_free_bytes Free space on the uploads volume in bytes.
# TYPE pharmy_uploads_free_bytes gauge
pharmy_uploads_free_bytes ${FREE_BYTES}
# HELP pharmy_uploads_used_pct Percentage of the uploads volume in use (0-100).
# TYPE pharmy_uploads_used_pct gauge
pharmy_uploads_used_pct ${USED_PCT}
# HELP pharmy_uploads_growth_bytes_per_hour Estimated growth rate of the uploads directory in bytes/hour.
# TYPE pharmy_uploads_growth_bytes_per_hour gauge
pharmy_uploads_growth_bytes_per_hour ${GROWTH_BPH}
EOF
