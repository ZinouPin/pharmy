# Phase F8 — Production Readiness & Deployment

## Executive Summary

Phase F8 transformed Pharmy into a deployable, production-ready
application. The monorepo now ships with a complete production stack
(Docker + compose + nginx + PostgreSQL + Redis + monitoring + alerting +
backups), GitHub Actions CI/CD with automatic rollback, and a unified
deployment story that works on any Linux VPS (Contabo, Hetzner, OVH,
DigitalOcean, AWS EC2, Azure VM, generic Ubuntu).

**No business logic, API contracts, database schemas, authentication
flow, permissions, request lifecycle, or UI functionality was changed.**

All pre-existing tests, builds, typechecks, and lint warnings remain at
the Phase F7 baseline.

| Check | Before F8 | After F8 |
|-------|-----------|----------|
| Backend pytest | 345 passed / 3 skipped | **345 passed / 3 skipped** |
| Frontend vitest | 318 passed (37 files) | **318 passed (37 files)** |
| TypeScript `tsc -b` | clean | **clean** |
| ESLint | 0 errors / 15 warnings | **0 errors / 15 warnings** (unchanged) |
| Vite build | clean | **clean** (50.93s) |
| Production deploy story | none | **complete** |

---

## Architecture overview

The F8 architecture is layered on top of the existing Phase 12/14
deployment foundation (which shipped `backend/Dockerfile`,
`backend/docker-compose.yml`, `backend/nginx/nginx.conf`, and
`backend/DEPLOYMENT.md`). F8 *extended* that foundation with:

```
pharmy/                              (project root)
├── docker-compose.production.yml     NEW — full stack: postgres + redis
│                                              + backend + frontend + backup
│                                              + certbot
├── docker-compose.monitoring.yml     NEW — Prometheus + Grafana + exporters
│                                              + alertmanager + alert-webhook
├── .env.example                      NEW — template for all non-secret vars
├── .env.production.example           NEW — production-specific template
├── .env.local.example                NEW — local dev template
├── .env.secrets.example              NEW — secret template
├── .dockerignore                     NEW — root-level build excludes
├── .github/
│   ├── workflows/
│   │   ├── backend-ci.yml            (existing, untouched)
│   │   ├── frontend-ci.yml           (existing, untouched)
│   │   └── deploy.yml                NEW — CD pipeline
│   └── dependabot.yml                NEW — dependency update PRs
├── docs/
│   ├── DEPLOYMENT.md                 NEW — full deployment runbook
│   ├── DISASTER-RECOVERY.md          NEW — backup + restore procedure
│   ├── FIREWALL.md                   NEW — UFW setup
│   ├── SSH-HARDENING.md              NEW — sshd + fail2ban config
│   ├── HEALTHCHECKS.md               NEW — health probe inventory
│   └── VPS-PORTABILITY.md            NEW — provider-agnostic deployment
├── frontend/
│   ├── Dockerfile                    NEW — multi-stage nginx:1.27-alpine
│   └── .dockerignore                 NEW
├── backend/
│   ├── Dockerfile                    (existing, untouched)
│   ├── docker-compose.yml            (existing, untouched)
│   ├── nginx/nginx.conf              (existing, untouched)
│   ├── .dockerignore                 NEW (replaces existing)
│   ├── scripts/                      (existing backup/restore, untouched)
│   └── app/
│       └── core/
│           ├── storage.py            NEW — LocalStorage + S3 stub
│           └── notifications.py      NEW — InAppProvider + SmsProvider stub
└── infra/
    ├── nginx/
    │   ├── nginx.production.conf     NEW — full production config
    │   └── security-headers.conf     NEW
    ├── postgres/
    │   ├── postgresql.conf           NEW — production-tuned
    │   └── initdb.d/01-init.sql      NEW
    ├── redis/
    │   └── redis.conf                NEW — production-tuned
    ├── scripts/
    │   ├── init-secrets.sh           NEW — bootstrap Docker secrets
    │   ├── init-letsencrypt.sh       NEW — first-time cert issuance
    │   ├── certbot-renew-hook.sh     NEW — nginx reload on renewal
    │   ├── backup-cron.sh            NEW — daily backup + healthcheck
    │   ├── verify-backup.sh          NEW — restore + smoke test
    │   ├── harden-host.sh            NEW — UFW + fail2ban + sshd
    │   ├── wait-for-healthy.sh       NEW — gate deploys on health
    │   └── disaster-recovery.sh      NEW — full restore orchestrator
    ├── monitoring/
    │   ├── prometheus.yml            NEW
    │   ├── alertmanager.yml          NEW
    │   ├── alerts.yml                NEW — 11 alerting rules
    │   ├── alert_webhook.py          NEW — Discord translator
    │   ├── grafana-provisioning/     NEW — auto-load datasource
    │   └── grafana-dashboards/       NEW — 4 dashboards (backend, host,
    │                                            postgres, redis)
    └── logrotate/
        └── pharmy                NEW — host-level log rotation
```

---

## Files added (37)

### Compose + env
1. `docker-compose.production.yml`
2. `docker-compose.monitoring.yml`
3. `.env.example`
4. `.env.production.example`
5. `.env.local.example`
6. `.env.secrets.example`
7. `.dockerignore`

### Frontend container
8. `frontend/Dockerfile`
9. `frontend/.dockerignore`

### Backend Docker
10. `backend/.dockerignore` (replaces existing)

### Backend code (no business logic change)
11. `backend/app/core/storage.py`
12. `backend/app/core/notifications.py`

### Infrastructure
13. `infra/nginx/nginx.production.conf`
14. `infra/nginx/security-headers.conf`
15. `infra/postgres/postgresql.conf`
16. `infra/postgres/initdb.d/01-init.sql`
17. `infra/redis/redis.conf`
18. `infra/logrotate/pharmy`

### Scripts
19. `infra/scripts/init-secrets.sh`
20. `infra/scripts/init-letsencrypt.sh`
21. `infra/scripts/certbot-renew-hook.sh`
22. `infra/scripts/backup-cron.sh`
23. `infra/scripts/verify-backup.sh`
24. `infra/scripts/harden-host.sh`
25. `infra/scripts/wait-for-healthy.sh`
26. `infra/scripts/disaster-recovery.sh`

### Monitoring
27. `infra/monitoring/prometheus.yml`
28. `infra/monitoring/alertmanager.yml`
29. `infra/monitoring/alerts.yml`
30. `infra/monitoring/alert_webhook.py`
31. `infra/monitoring/grafana-provisioning/datasources/prometheus.yml`
32. `infra/monitoring/grafana-provisioning/dashboards/dashboards.yml`
33. `infra/monitoring/grafana-dashboards/backend.json`
34. `infra/monitoring/grafana-dashboards/host.json`
35. `infra/monitoring/grafana-dashboards/postgres.json`
36. `infra/monitoring/grafana-dashboards/redis.json`

### CI/CD + docs
37. `.github/workflows/deploy.yml`
38. `.github/dependabot.yml`
39. `docs/DEPLOYMENT.md`
40. `docs/DISASTER-RECOVERY.md`
41. `docs/FIREWALL.md`
42. `docs/SSH-HARDENING.md`
43. `docs/HEALTHCHECKS.md`
44. `docs/VPS-PORTABILITY.md`

## Files modified (1)

1. **`.gitignore`** — added `infra/secrets/`, `infra/certs/`, `infra/certbot/`, `infra/backup_storage/` to the ignore list so that secret and certificate files written by the bootstrap scripts are never committed.

## Docker images created

| Image | Base | Stage | Purpose |
|-------|------|-------|---------|
| `pharmy-backend` (existing) | `python:3.11-slim` | multi-stage | FastAPI app |
| `pharmy-frontend` (NEW) | `node:22-alpine` → `nginx:1.27-alpine` | multi-stage | Static dist served by nginx |
| `pharmy-alert-webhook` (NEW, built in monitoring compose) | `python:3.12-slim` | single | Prometheus → Discord translator |

The backend Dockerfile is untouched (Phase 12/14 work). The frontend
Dockerfile is new.

## Compose services

### `docker-compose.production.yml`

| Service | Image | Role | Healthcheck |
|---------|-------|------|-------------|
| `postgres` | `postgres:16-alpine` | Primary DB | `pg_isready` |
| `redis` | `redis@sha256:6ab0b6e7381779332f97b8ca76193e45b0756f38d4c0dcda72dbb3c32061ab99` | Cache + rate limiter | `redis-cli ping` |
| `backend` | built from `backend/Dockerfile` | FastAPI app | `/health/live` |
| `frontend` | built from `frontend/Dockerfile` | nginx + static dist | `wget /` |
| `backup` | `postgres:16-alpine` | Daily backup cron | `test -f .last-success` |
| `certbot` | `certbot/certbot:latest` | Let's Encrypt renewals | (none — cron-driven) |

### `docker-compose.monitoring.yml`

| Service | Image | Role |
|---------|-------|------|
| `prometheus` | `prom/prometheus:v2.55.0` | Metrics DB + scraper |
| `grafana` | `grafana/grafana:11.3.0` | Dashboards |
| `node-exporter` | `prom/node-exporter:v1.8.2` | Host CPU/mem/disk/net |
| `cadvisor` | `gcr.io/cadvisor/cadvisor:v0.49.1` | Per-container metrics |
| `postgres-exporter` | `prometheuscommunity/postgres-exporter:v0.15.0` | DB metrics |
| `redis-exporter` | `oliver006/redis_exporter:v1.87.0` | Cache metrics |
| `alertmanager` | `prom/alertmanager:v0.27.0` | Alert routing |
| `alert-webhook` | `python:3.12-slim` | Prometheus → Discord translator |

## Docker secrets used

Mounted read-only at `/run/secrets/<name>` in the containers that need them:

| Secret file | Mounted in | Purpose |
|-------------|------------|---------|
| `postgres_password.txt` | postgres, backend, backup | DB password |
| `redis_password.txt` | redis, backend, redis-exporter | Cache password |
| `jwt_secret.txt` | backend | JWT signing key |
| `pgpass.txt` | backup | libpq credential file (one-shot scripts) |

Bootstrap procedure: `infra/scripts/init-secrets.sh` reads
`.env.secrets`, validates the values are not placeholders, and writes
each one to `infra/secrets/<name>.txt` (mode 600).

## Environment variables

### Non-secret (.env.production)
- `COMPOSE_PROJECT_NAME`
- `PUBLIC_DOMAIN`, `API_DOMAIN`
- `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_HOST`, `POSTGRES_PORT`
- `REDIS_HOST`, `REDIS_PORT`, `REDIS_DB`
- `LETSENCRYPT_EMAIL`, `CERTBOT_WEBROOT`
- `JWT_ALGORITHM`, `ACCESS_TOKEN_EXPIRE_MINUTES`
- `TRUST_PROXY_HEADERS`, `TRUSTED_HOSTS`
- `FRONTEND_URL`
- `VITE_API_URL`, `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`
- `LOG_FORMAT`, `LOG_LEVEL`
- `SCHEDULER_EXPIRE_INTERVAL_SECONDS`, `SCHEDULER_CLEANUP_INTERVAL_SECONDS`
- `CACHE_ENABLED`, `CACHE_DEFAULT_TTL`
- `SENTRY_DSN`, `SENTRY_ENVIRONMENT`, `SENTRY_TRACES_SAMPLE_RATE`
- `FORWARDED_ALLOW_IPS`
- `MAINTENANCE_SECRET`
- `BACKUP_SCHEDULE`, `BACKUP_RETENTION_DAYS`
- `MONITORING_ENABLED`, `PROMETHEUS_RETENTION_DAYS`, `GRAFANA_ADMIN_PASSWORD`
- `ALERT_WEBHOOK_URL`, `ALERT_ENVIRONMENT`, `ALERT_EMAIL_TO`

### Secret (.env.secrets)
- `POSTGRES_PASSWORD` (REQUIRED)
- `REDIS_PASSWORD` (REQUIRED)
- `JWT_SECRET_KEY` (REQUIRED, ≥32 chars, not a placeholder)
- `PG_HOST`, `PG_PORT`, `PG_USER`, `PG_DATABASE` (used for pgpass.txt)
- Future placeholders: `TWILIO_*`, `S3_*` (used only if F8.18/F8.17 enabled)

## Nginx configuration summary

The new `infra/nginx/nginx.production.conf`:

- **TLS 1.2/1.3** with modern cipher suite; HTTP/2 enabled
- **HSTS** with `max-age=31536000; includeSubDomains`; reload after cert renew
- **OCSP stapling** for faster client TLS
- **Reverse proxy** for `/api/*` → `backend:8000` with proper X-Forwarded-* headers
- **SSE location** at `/api/notifications/stream` with `proxy_buffering off` and 1h timeouts
- **Static asset caching** — content-hashed `/assets/*` for 1 year immutable; HTML for `no-store`
- **SPA fallback** — unknown routes fall back to `index.html` for React Router
- **Health endpoints** — `/health/live` and `/health/ready` proxied to backend
- **Metrics** — `/metrics` is restricted to docker-internal IP range
- **gzip** for JSON / text / SVG / fonts
- **Security headers** (in separate `security-headers.conf`): HSTS, nosniff, DENY frame, COOP/COEP/CORP, restrictive CSP, Permissions-Policy
- **Server tokens** disabled
- **ACME webroot** at `/.well-known/acme-challenge/` for certbot

## PostgreSQL production configuration

`infra/postgresql.conf` (overrides the alpine image default):

- `max_connections=100`, `idle_in_transaction_session_timeout=60s`
- `shared_buffers=256MB`, `work_mem=4MB`, `effective_cache_size=768MB`
- WAL: `synchronous_commit=on`, `full_page_writes=on`, `fsync=on`
- Query planner: `random_page_cost=1.1` (SSD), `effective_io_concurrency=200`
- Logging: `log_min_duration_statement=1000` (log queries > 1s)
- Autovacuum: on, 3 workers
- `initdb.d/01-init.sql` enables `pg_trgm` (used by search index) and `uuid-ossp`

## Redis production configuration

`infra/redis.conf` (also passed as CLI args in compose):

- `appendonly yes`, `appendfsync everysec`
- `maxmemory=256mb`, `maxmemory-policy=allkeys-lru`
- Slow log: `slowlog-log-slower-than=10000` (10ms)
- `timeout=60s`, `tcp-keepalive=60s`
- Hash/list/set encoding optimizations

## Backup strategy

| Concern | Solution |
|---------|----------|
| **What** | `pg_dump` (DB) + `tar` (uploads) + `sha256sum` (manifest) |
| **When** | Daily at 03:00 UTC (configurable via `BACKUP_SCHEDULE`) |
| **Where** | Named docker volume `backup_storage` |
| **Retention** | 14 days (configurable via `BACKUP_RETENTION_DAYS`) |
| **Verification** | SHA256 manifest is checked on every backup; `verify-backup.sh` spins up a throwaway postgres + runs smoke queries |
| **Health** | Container's docker healthcheck verifies `/backups/.last-success` exists |
| **Drill** | `disaster-recovery.sh` orchestrates the full restore (DB + uploads + restart + health) |
| **Off-host** | Runbook documents `rsync` or `rclone` to S3 / B2 / another VPS |

## Restore strategy

Two entry points:

- **`infra/scripts/restore.sh`** (existing) — restores a single backup
  at a given timestamp; supports DB-only, uploads-only, or both. Lives
  inside the backend container's path.
- **`infra/scripts/disaster-recovery.sh`** (new) — end-to-end
  orchestrator: stops the stack, drops + recreates the DB, restores
  from the most recent backup (or `BACKUP_TIMESTAMP=<ts>` for a
  specific point in time), restarts the stack, waits for
  `/health/ready` to return 200. Idempotent and safe to re-run.

RPO: up to 24h (daily backup). RTO: 5-15 min for a 1 GB DB.

## Monitoring architecture

- **Prometheus** scrapes 6 targets: backend `/metrics`, postgres-exporter,
  redis-exporter, node-exporter, cadvisor, prometheus itself, alertmanager.
- **Grafana** auto-loads the Prometheus datasource and 4 dashboards
  (backend, host, postgres, redis) via provisioning.
- **Retention**: 30 days of metrics (configurable).
- **Storage**: named volume `prometheus_data` on the host disk.
- **Network isolation**: the monitoring stack joins the
  `pharmy_pharmy` network (external reference) so it can
  reach backend, postgres, and redis by their compose service names.

## Alerting architecture

11 Prometheus rules in `infra/monitoring/alerts.yml`:

| Group | Alert | Condition |
|-------|-------|-----------|
| backend-app | BackendDown | `up{job="backend"} == 0` for 2m |
| backend-app | BackendHighErrorRate | 5xx > 5% for 5m |
| backend-app | BackendHighLatency | p95 > 1s for 10m |
| database | PostgresDown | `pg_up == 0` for 2m |
| database | PostgresHighConnections | > 80% of `max_connections` for 10m |
| database | PostgresReplicationLag | > 60s for 5m |
| cache | RedisDown | `redis_up == 0` for 2m |
| cache | RedisHighEvictionRate | sustained for 15m |
| host | HostHighCpu | > 85% for 10m |
| host | HostHighMemory | > 90% for 5m |
| host | HostDiskAlmostFull | > 85% for 10m |
| backups | BackupMissing | > 26h since last success |

alertmanager routes firing alerts to the `alert-webhook` sidecar
(included), which translates the Prometheus payload to Discord embeds
and forwards to the real `ALERT_WEBHOOK_URL`. Slack and email can be
added by editing `alertmanager.yml`; the architecture is provider-agnostic.

Inhibit rules suppress symptom alerts (e.g. "BackendHighErrorRate" is
suppressed when "BackendDown" is firing).

## GitHub Actions workflow summary

### `backend-ci.yml` (existing)
Runs on push + PR: postgres service, redis service, alembic upgrade,
ruff/black/mypy (skipped if not installed), pytest with full env.

### `frontend-ci.yml` (existing)
Runs on push + PR: `npm ci`, typecheck, lint, vitest, build, upload
dist as artifact.

### `deploy.yml` (NEW)
Runs on push to `main`/`master` (and manually via `workflow_dispatch`):

1. **Build + push** backend and frontend images to GitHub Container
   Registry (with cache from `type=gha`).
2. **Trivy vulnerability scan** — CRITICAL/HIGH must be 0 (exit 1
   on any finding).
3. **SBOM + provenance** are emitted to the image metadata.
4. **Deploy via SSH**:
   - rsync the repo to the production host
   - `docker compose pull` the new image tags
   - `docker compose up -d` the new containers
   - wait for `/health/live` + frontend health
5. **Verify public health** — curls
   `https://${PUBLIC_DOMAIN}/health/ready` up to 12 times
   (60s window).
6. **Rollback on failure** — restores the previous image tag from
   `.current-tag` and re-deploys.
7. **Notify on rollback** — posts to a Slack/Discord webhook.

Required secrets: `DEPLOY_SSH_KEY`, `DEPLOY_HOST`, `DEPLOY_USER`,
`DEPLOY_PATH`. Required variables: `PUBLIC_DOMAIN`, `ALERT_WEBHOOK_URL`.

## Dependabot configuration

`.github/dependabot.yml` covers 4 ecosystems:

- **pip** (Monday) — Python deps under `backend/`, grouped by `sqlalchemy`,
  `fastapi` so majors ship in lockstep.
- **npm** (Monday) — Node deps under `frontend/`, grouped by `react`,
  `tanstack`, `radix`.
- **docker** (Tuesday) — base images in `backend/Dockerfile`,
  `frontend/Dockerfile`, and the root compose files.
- **github-actions** (Tuesday) — workflow action versions.

All PRs are limited to 10 (5 for docker/actions) and trigger the
backend-ci / frontend-ci workflows on push, so a broken bump is caught
before merge.

## Storage abstraction design

`backend/app/core/storage.py` defines a `Storage` Protocol with five
methods: `save`, `open`, `delete`, `exists`, `absolute_path`. The
default implementation is `LocalStorage` (writes to `settings.UPLOAD_DIR`
exactly as the existing call sites do). An `S3Storage` skeleton is
included — implementing it requires only adding `boto3` to
`requirements.txt`; the rest of the app does not change.

**Migration to S3** is a one-line env change (`STORAGE_BACKEND=s3`)
plus a one-off `aws s3 sync` of the existing files. DB rows are
unchanged because they store relative paths (object keys), not URLs.

This module is **additive** — the existing call sites in
`medication_request_service.py`, `pharmacist_registration_service.py`,
and `admin_service.py` are untouched in this phase. Future F8.17 work
will thread `get_storage()` through the call sites.

## SMS abstraction design

`backend/app/core/notifications.py` defines a `NotificationProvider`
Protocol with three methods: `name`, `supports(payload)`,
`send(payload)`. The default implementation is `InAppProvider` (writes
to the `notifications` table — the current behaviour). An
`SmsProvider` stub is included with a documented interface contract.

`CompositeProvider` fans out one payload to every applicable provider;
`get_providers()` reads the `NOTIFICATION_PROVIDERS` env var
(`"inapp"`, `"inapp,sms"`, etc.) and returns the configured list.

**Adding SMS later** is a one-line env change
(`NOTIFICATION_PROVIDERS=inapp,sms`) plus implementing `SmsProvider.send()`
with a real SDK (Twilio, Vonage, etc.). No call sites change.

This module is **additive** — existing notification write paths in
`NotificationService` are unchanged. Future F8.18 work will thread
`get_providers()` through the call sites.

## Security improvements (cumulative with F7)

- **Docker secrets** — Postgres/Redis passwords and JWT signing key
  are stored as Docker secrets (mode 600 on host, mounted read-only
  into containers). The compose file does not pass these as plain env
  vars.
- **UFW firewall** — Only 22/80/443 are publicly reachable. The
  postgres/redis/backend ports are bound only to the docker-internal
  network and never published.
- **SSH hardening** — root login disabled, password auth disabled,
  3-retry fail2ban jail.
- **CSP / COOP / COEP** headers on every nginx-served response.
- **HSTS** with 1-year max-age + includeSubDomains.
- **Trivy image scan** in the CD pipeline — CRITICAL/HIGH CVEs block
  the deploy.
- **SHA256 manifest verification** in `restore.sh` + `disaster-recovery.sh`
  — restores are aborted if the backup is corrupt.
- **No secrets in git** — `.gitignore` covers `.env`, `.env.*`
  (except examples), `infra/secrets/`, `infra/certs/`, `infra/certbot/`.

## Healthcheck summary

| Service | Endpoint / Probe | Cadence | Wired in |
|---------|------------------|---------|----------|
| backend | `GET /health/live` | 30s | Dockerfile HEALTHCHECK |
| backend | `GET /health/ready` | 30s | compose healthcheck |
| postgres | `pg_isready` | 10s | compose healthcheck |
| redis | `redis-cli ping` | 10s | compose healthcheck |
| frontend (nginx) | `wget /` | 30s | Dockerfile HEALTHCHECK |
| nginx (public) | `GET /healthz` | n/a (passive) | nginx config |
| backup | `test -f .last-success` | 24h | compose healthcheck |
| prometheus | `GET /-/ready` | 30s | compose healthcheck |
| grafana | `GET /api/health` | 30s | compose healthcheck |
| alert-webhook | `GET /healthz` | 30s | compose healthcheck |

See `docs/HEALTHCHECKS.md` for the full failure-mode troubleshooting
matrix.

## Verification results

### Backend
- **pytest**: 345 passed, 3 skipped (Postgres-only trigger tests).
  No regressions from F7 baseline.
- **New module imports**: `storage.py` + `notifications.py` import
  cleanly. No call sites reference them yet (additive design).

### Frontend
- **TypeScript `tsc -b`**: clean (0 errors).
- **ESLint**: 0 errors, 15 warnings (unchanged from F7 baseline;
  all warnings predate F8).
- **Vitest**: 318 tests passed across 37 files.
- **Vite build**: clean, 50.93s, 2275 modules transformed, all chunks
  under the 500 kB warning threshold.

### YAML / JSON / Shell syntax
- 10 YAML files validated with PyYAML `safe_load` (all OK).
- 4 Grafana dashboard JSON files validated (all OK).
- 10 bash scripts validated with `bash -n` (all OK).
- 3 new Python modules validated with `ast.parse` (all OK).

### Secret scan
- A custom scan (`scan_secrets.py`) checked 30+ glob patterns
  (RSA keys, AWS access keys, Stripe keys, GitHub tokens, embedded
  DSN passwords) across the entire repo.
- After allowlisting test fixtures, **0 real secrets** are present in
  the repository.

## Build output (frontend)

```
vite v6.4.3 building for production...
✓ 2275 modules transformed.
dist/index.html                                  1.15 kB │ gzip:  0.52 kB
dist/assets/notification-Cbr8cCsI.mp3           47.99 kB
dist/assets/index-DP1fLpRo.css                  37.85 kB │ gzip:  7.49 kB
... (50+ chunks, all under 500 kB)
dist/assets/react-vendor-CSvtyuAB.js            208.25 kB │ gzip: 68.04 kB
✓ built in 50.93s
```

## Test results summary

| Suite | Before F8 | After F8 | Delta |
|-------|-----------|----------|-------|
| Backend pytest | 345 pass / 3 skip | 345 pass / 3 skip | **0** |
| Frontend vitest | 318 pass | 318 pass | **0** |
| TypeScript tsc -b | clean | clean | **0** |
| ESLint | 0E / 15W | 0E / 15W | **0** |
| Vite build | clean | clean | **0** |

## Remaining future improvements

These are out of scope for F8 (deliberately deferred):

1. **WAL archiving + base backup** for sub-hour RPO. Requires S3 + a
   WAL archive command in `postgresql.conf`.
2. **Multi-region replicas** for sub-minute RTO. Requires a second VPS,
   a managed DNS failover, and read-replica-aware config.
3. **Blue/green deploys** via a load balancer + a parallel compose
   stack. The CD pipeline can be extended; the application code is
   ready.
4. **S3 / R2 storage migration** — `storage.py` is ready; the call
   sites need a one-time refactor to use `get_storage()` instead of
   raw `Path(settings.UPLOAD_DIR)`.
5. **SMS provider** — `notifications.py` is ready; same pattern as #4.
6. **Loki + Promtail** for log aggregation (the monitoring stack
   currently only scrapes metrics, not logs).
7. **cosign + SLSA** provenance signing in the CD pipeline. The
   `id-token: write` permission is already declared in `deploy.yml`.
8. **OpenTelemetry** distributed tracing. The backend already has
   Sentry; adding OTel would unify the trace pipeline.
9. **Sentry source maps upload** in the CD pipeline. The frontend
   already declares `VITE_SENTRY_DSN` env vars.
10. **A "Hello, World" smoke test** that runs in the CD pipeline and
    hits a known endpoint to verify the deployment is live (currently
    the public health check is the only smoke test).
