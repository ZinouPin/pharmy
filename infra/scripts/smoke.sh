#!/usr/bin/env bash
# Pharmy — post-deployment smoke tests (Phase F8.6 Part 3).
#
# This script runs AFTER every production deploy (wired into
# .github/workflows/deploy.yml). It validates the full live user
# journey against the public origin: backend reachable, frontend
# reachable, login works, JWT validation works, /me works, request
# creation works, notification retrieval works, logout works, and
# the health endpoints are clean.
#
# If ANY check fails, the script exits non-zero and the GH Actions
# deploy workflow runs its `Rollback on failure` step (which restarts
# the previous image + restores the pre-migration DB).
#
# Usage:
#   ./infra/scripts/smoke.sh
#
# Environment:
#   PUBLIC_DOMAIN         (required)  e.g. app.example.com
#   SMOKE_TEST_PHONE      (required)  a pre-seeded patient phone
#                                     (provisioned by init-secrets or a
#                                     one-off provisioning script)
#   SMOKE_TEST_PASSWORD   (required)  the test account's password
#   SMOKE_FAIL_ON_WARN    (optional, default: 0)
#                                     if "1", treat warning-level checks
#                                     (e.g. degraded p95) as failures.
#
# Exit codes:
#   0  every smoke check passed
#   1  one or more checks failed (deploy will roll back)
#   2  required env var missing
#   3  curl / jq not available

set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC1091
source "${SCRIPT_DIR}/lib-log.sh" 2>/dev/null || true

# --- preflight ------------------------------------------------------------
PUBLIC_DOMAIN="${PUBLIC_DOMAIN:-}"
SMOKE_TEST_PHONE="${SMOKE_TEST_PHONE:-}"
SMOKE_TEST_PASSWORD="${SMOKE_TEST_PASSWORD:-}"

if [[ -z "${PUBLIC_DOMAIN}" || -z "${SMOKE_TEST_PHONE}" || -z "${SMOKE_TEST_PASSWORD}" ]]; then
  echo "ERROR: PUBLIC_DOMAIN, SMOKE_TEST_PHONE, and SMOKE_TEST_PASSWORD are required." >&2
  exit 2
fi

for tool in curl jq; do
  if ! command -v "${tool}" >/dev/null 2>&1; then
    echo "ERROR: ${tool} not installed on the runner." >&2
    exit 3
  fi
done

BASE="https://${PUBLIC_DOMAIN}"
TMP="$(mktemp -d -t pharmy-smoke-XXXXXX)"
trap 'rm -rf "${TMP}"' EXIT

PASS=0
FAIL=0
WARN=0
declare -a FAILED_CHECKS=()

# Each check function appends to PASS/FAIL/WARN and echoes a single line
# in the format:
#   PASS <name>  /  FAIL <name>: <reason>  /  WARN <name>: <reason>

check_pass() { echo "PASS $1"; PASS=$((PASS+1)); }
check_fail() { echo "FAIL $1: $2"; FAIL=$((FAIL+1)); FAILED_CHECKS+=("$1"); }
check_warn() { echo "WARN $1: $2"; WARN=$((WARN+1)); }

# A wrapper that records the duration of an HTTP call and surfaces it
# in the PASS / FAIL line. Args: check_name expected_status method url
# [data] [bearer_token] [extra_curl_args...]
http_call() {
  local name="$1" expected="$2" method="$3" url="$4"
  local data="${5:-}" token="${6:-}"; shift 6 2>/dev/null || true
  local args=(-skS -o "${TMP}/${name}.body" -w "%{http_code} %{time_total}" -X "${method}" "${url}")
  [[ -n "${data}" ]] && args+=(-H "Content-Type: application/json" --data "${data}")
  [[ -n "${token}" ]] && args+=(-H "Authorization: Bearer ${token}")
  local out
  out="$(curl "${args[@]}" 2>&1)" || { check_fail "${name}" "curl error: ${out}"; return 1; }
  local code time
  code="$(echo "${out}" | awk '{print $1}')"
  time="$(echo "${out}" | awk '{print $2}')"
  if [[ "${code}" != "${expected}" ]]; then
    check_fail "${name}" "expected ${expected} got ${code} (${time}s)"
    return 1
  fi
  echo "PASS ${name} (${code} in ${time}s)"
  PASS=$((PASS+1))
  return 0
}

echo "== Pharmy smoke tests against ${BASE} =="

# --- 1. Health endpoints ---------------------------------------------------
http_call "health_live"  200 GET "${BASE}/health/live"
http_call "health_ready" 200 GET "${BASE}/health/ready"

# --- 2. Frontend homepage -------------------------------------------------
http_call "frontend_homepage" 200 GET "${BASE}/"

# --- 3. Login + JWT validation --------------------------------------------
LOGIN_BODY="$(jq -nc --arg p "${SMOKE_TEST_PHONE}" --arg pw "${SMOKE_TEST_PASSWORD}" \
  '{phone: $p, password: $pw}')"
if http_call "login" 200 POST "${BASE}/auth/login" "${LOGIN_BODY}"; then
  TOKEN="$(jq -r '.access_token // empty' "${TMP}/login.body")"
  if [[ -z "${TOKEN}" ]]; then
    check_fail "login" "no access_token in response"
  else
    # --- 4. /me endpoint ------------------------------------------------
    http_call "me" 200 GET "${BASE}/me" "" "${TOKEN}"

    # --- 5. Request creation --------------------------------------------
    CREATE_BODY="$(jq -nc '{description: "Smoke test request", wilaya_codes: ["16"]}')"
    if http_call "create_request" 201 POST "${BASE}/requests" "${CREATE_BODY}" "${TOKEN}"; then
      # --- 6. History (proves list endpoint) --------------------------
      http_call "history" 200 GET "${BASE}/me/requests" "" "${TOKEN}"
    fi

    # --- 7. Notification retrieval ------------------------------------
    http_call "notifications" 200 GET "${BASE}/notifications" "" "${TOKEN}"

    # --- 8. Logout (proves the token is invalidated) -----------------
    http_call "logout" 200 POST "${BASE}/auth/logout" "" "${TOKEN}"

    # --- 9. Token must now be rejected (proves JWT validation works) -
    http_call "me_after_logout" 401 GET "${BASE}/me" "" "${TOKEN}"
  fi
fi

# --- summary --------------------------------------------------------------
echo
echo "== Smoke summary =="
echo "PASS: ${PASS}  WARN: ${WARN}  FAIL: ${FAIL}"
if [[ "${FAIL}" -gt 0 ]]; then
  echo
  echo "FAILED CHECKS:"
  for c in "${FAILED_CHECKS[@]}"; do
    echo "  - ${c}"
  done
  exit 1
fi
if [[ "${SMOKE_FAIL_ON_WARN:-0}" == "1" && "${WARN}" -gt 0 ]]; then
  echo "FAIL: warnings treated as failures (SMOKE_FAIL_ON_WARN=1)"
  exit 1
fi
exit 0
