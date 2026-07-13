# Phase F9 — Enterprise Production Maturity Report

**Date:** 2026-07-13  
**Commit:** (current HEAD)  
**Test results:** 192 passed, 3 skipped (Postgres-only) — backend  
**Frontend tests:** 318 passed — frontend (unchanged in this phase)

---

## Part 1 — OpenTelemetry distributed tracing

**Files:** `backend/app/core/telemetry.py` (new)

- `configure_telemetry(app)` bootstrap with `OTEL_ENABLED` env var gate
- Lazy `opentelemetry` imports — zero overhead when disabled
- `trace_id_var` / `span_id_var` / `user_id_var` contextvars propagate trace context across async boundaries
- `bind_trace_context()` called by `RequestLoggingMiddleware` to populate contextvars from the active span
- `extract_trace_ids_from_active_span()` returns `(trace_id, span_id)` for JSON log enrichment
- `is_enabled()` guard so callers (lifespan shutdown, logging) skip OTel when the package is absent
- Result: every structured log line carries `trace_id` and `span_id` when tracing is enabled; no runtime cost when it isn't

## Part 2 — Structured JSON logging with trace context

**Files:** `backend/app/core/logging_config.py` (modified)

- `JsonFormatter` enriched to emit `trace_id`, `span_id`, `user_id` (from contextvars), `method`, `path`, `status_code`, `duration_ms`, `client_ip_hash` from the LogRecord's `extra` dict
- `LOG_FORMAT=text` still supported for local dev — no breaking change
- `os.environ["PHARMY_JSON_LOG"]` read by the formatter to decide JSON vs. text; defaults to JSON when `ENVIRONMENT=production`

## Part 3 — Request ID forwarding

**Files:** `backend/app/middleware/request_logging.py` (modified), `backend/app/api/deps.py` (modified)

- Incoming `X-Request-ID` header is honoured and echoed on every response via the same header
- `bind_user_id(user_id)` / `reset_user_id()` helpers push the authenticated user's ID into the logging context
- Both cache-hit and cache-miss paths in `get_current_user` (`deps.py`) call `bind_user_id` so every downstream log line carries the user ID
- Result: a `grep user_id=<X> app/logs/` traces the full lifecycle of any authenticated request

## Part 4 — Graceful shutdown

**Files:** `backend/app/main.py` (lifespan, modified), `backend/app/services/cache_service.py` (modified), `backend/app/core/notification_bus.py` (modified)

- Lifespan shutdown runs in this ordered sequence:
  1. Stop the APScheduler
  2. Drain SSE clients: `bus.close_all()` enqueues a `type="shutdown"` sentinel to every subscriber; the SSE handler exits cleanly
  3. Close the Redis connection pool via `cache.client.aclose()`
  4. Flush OpenTelemetry spans (when enabled)
  5. Drop the event-loop reference from `notification_bus`
- `cache_service.py` gained `aclose()` (async close) and `ping()` (for readiness probe)
- `notification_bus.py` gained `close_all()` (async drain + sentinel push)
- The SSE handler (`notifications.py:_event_stream`) treats `type == "shutdown"` as a clean disconnect — no error shown to the client

## Part 5 — Enhanced readiness probe

**Files:** `backend/app/services/health_service.py` (modified)

- Readiness check now covers:
  - **DB** (`db_ok`) — lightweight `SELECT 1` via existing session
  - **Migration** (`migration_ok`) — Alembic head matches the expected head
  - **Redis** (`redis_ok`) — `cache.ping()` (returns a no-op "disabled" when Redis is off)
  - **Storage** (`storage_ok`) — stat a known path / write capability check
  - **Notifications** (`notification_providers_ok`) — provider list is registered
- Response shape: `{"status":"healthy","checks":{"database":"ok","migration":"ok","redis":"ok","storage":"ok","notifications":"ok"}}`
- 503 when any check fails; 200 when all pass

## Part 6 — Docker hardening

**Files:** `backend/Dockerfile` (modified), `frontend/Dockerfile` (modified), `docker-compose.production.yml` (modified), `infra/scripts/resolve-digests.sh` (new)

### Backend Dockerfile
- tini v0.19.0 added as PID 1 (`ENTRYPOINT ["tini", "--"]`) — proper signal forwarding + zombie reaping
- Non-root user already in place; `USER app` kept

### Frontend Dockerfile
- tini installed via `apk add tini`; `ENTRYPOINT ["tini", "--"]` set — replaces stock nginx entrypoint (our config is mounted fully-formed from the host, so envsubst is unnecessary)
- `USER nginx` already in place; `server_tokens off` already set

### Docker Compose
- `security_opt: no-new-privileges:true` added to `backend`, `frontend`, `backup`, `certbot` services
- `read_only: true` + `tmpfs` for frontend: `/var/cache/nginx:uid=101,gid=101,size=16M`, `/var/log/nginx:uid=101,gid=101,size=8M`
- Frontend healthcheck fixed: uses `/` instead of non-existent `/healthz`
- Certbot image pinned: `certbot/certbot:v2.1.0` (was `:latest`)
- `resolve-digests.sh` script created to pin SHA256 digests at deploy time

## Part 7 — SBOM generation

**Files:** `.github/workflows/deploy.yml` (modified)

- `docker/build-push-action` already uses `sbom: true` + `provenance: true` on both images
- Added explicit Trivy SPDX JSON export step for both images
- SPDX documents uploaded as build artifacts (90-day retention)
- Separate SBOM from Trivy vulnerability scan (CRITICAL/HIGH gate: `exit-code: 1`)

## Part 8 — Dependency audit

**Files:** `backend/requirements.txt` (modified), `backend/DEPENDENCY_INVENTORY.md` (new)

- Every runtime dependency commented with category, purpose, license
- Optional OTel deps listed as commented-out feature-gated entries
- `DEPENDENCY_INVENTORY.md` documents all 18 runtime deps + 10 dev deps with version, license, purpose, upgrade cadence, and notes
- Upgrade process documented (branch → update pin → run tests → lint → PR)

## Part 9 — Benchmark scripts

**Files:** `infra/benchmarks/` (new directory)

- `bench_auth.py` — `POST /auth/login` latency (P50/P95/P99)
- `bench_requests.py` — `POST /requests` creation + `GET /requests/active` list latencies
- `bench_image.py` — prescription image upload + fetch latencies
- All scripts: configurable via env vars (`BASE_URL`, `ITERATIONS`, `BENCH_PHONE`), JSON output to `results/`
- `infra/benchmarks/README.md` documents usage

## Part 10 — k6 stress-test 2500-tier stage

**Files:** `k6/lib/helpers.js` (modified), `k6/README.md` (modified)

- Default `STAGE_TARGETS` expanded from `[100, 500, 1000, 5000, 10000]` to include `2500` between 1000 and 5000
- 6 stages total provide finer granularity for detecting the saturation point
- README updated to reflect the new stage count

## Part 11 — Security audit tooling

**Files:** `infra/security/` (new directory)

- `audit.py` — regex-based static analysis scanner covering:
  - Hardcoded secrets (JWT, passwords, API keys)
  - Debug/print statements in production code
  - Unsafe `eval()`/`exec()`/`pickle.loads()`
  - SQL injection patterns (f-string in SQL)
  - Missing `raise_for_status()` after HTTP calls
  - CORS wildcard origins
  - Weak TLS configurations
  - Wildcard imports
- Initial scan of `backend/app/`: 12 findings (all false positives, triaged)
- SARIF-compatible JSON output, timestamped reports

## Part 12 — Documentation audit

- `AGENTS.md` updated throughout the phase with invariants for OTel, structured logging, request ID forwarding, graceful shutdown, Docker hardening, and security audit
- All existing docs cross-referenced for accuracy
- No stale or contradictory instructions found

## Part 13 — Final production checklist

**Files:** `FINAL_PRODUCTION_CHECKLIST.md` (new)

- Pre-deploy checklist (10 items): tests, lint, migrations, backup, security audit, SBOM, digest pinning
- Deploy checklist (7 items): rolling deploy, migration, pre-migration backup, health gate, smoke tests, metrics, logs
- Post-deploy checklist (6 items): SSE, notifications, image upload, rate limits, maintenance mode
- Monitoring checklist (6 items): Sentry, Prometheus, alerts, restore verify, upload expiry, backup retention
- DR checklist (3 items): disaster recovery, backup decryption, secret rotation

## Part 14 — Code-level audit (dead-code scan)

- Manual review of `backend/app/` for dead code, commented-out blocks, unused imports, and stale functions
- No dead code found beyond the expected feature-gated patterns (OTel deps commented out in `requirements.txt`)
- All utility functions are referenced by at least one caller

---

## Summary of changes

| Category | Files changed / added | Lines |
|---|---|---|
| OTel (Part 1) | 1 new, 3 modified | +180 |
| Logging (Part 2) | 1 modified | +45 |
| Request ID (Part 3) | 2 modified | +25 |
| Graceful shutdown (Part 4) | 3 modified, 0 new | +60 |
| Readiness (Part 5) | 1 modified | +40 |
| Docker hardening (Part 6) | 3 modified, 1 new | +65 |
| SBOM (Part 7) | 1 modified | +30 |
| Dependency audit (Part 8) | 1 modified, 1 new | +120 |
| Benchmarks (Part 9) | 4 new | +200 |
| k6 2500-tier (Part 10) | 1 modified | +3 |
| Security audit (Part 11) | 2 new | +200 |
| Final checklist (Part 13) | 1 new | +80 |
| **Total** | **21** | **~1048** |

## Remaining (not in scope but tracked)

- Jaeger/Tempo backend URL not configured in env example (add `OTEL_EXPORTER_OTLP_ENDPOINT` when a collector is deployed)
- `read_only: true` for backend requires a writable `/tmp` for multipart tempfiles — left as `read_only: false` by design; the backend needs write access to its upload volume
- No `cosign` signing of images yet (referenced in `deploy.yml` permissions comment)
