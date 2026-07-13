# Pharmy — Final Production Readiness Checklist (Phase F9 Part 13)

Use this checklist before every production deploy. Each item links to the
relevant Phase / invariant.

## Pre-deploy

- [ ] **Tests pass** — `cd backend && python -m pytest tests/ -q` (192 passed, 3 skipped Postgres-only)
- [ ] **Frontend builds** — `cd frontend && npm run build`
- [ ] **TypeScript typechecks** — `cd frontend && npx tsc --noEmit`
- [ ] **Lint passes** — `ruff check backend/app/` (zero errors)
- [ ] **No pending migrations** — `cd backend && alembic check` (returns "No new revisions")
- [ ] **Backup tested** — `./infra/scripts/verify-backup.sh` (latest backup decrypts + restores)
- [ ] **Docker images build** — `docker compose -f docker-compose.production.yml build` (no failures)
- [ ] **Security audit** — `python infra/security/audit.py` (no HIGH findings unreviewed)
- [ ] **SBOM generated** — `trivy image --format spdx-json` attached to build
- [ ] **Digests pinned** — `./infra/scripts/resolve-digests.sh` run after any base-image bump
- [ ] **Dependency audit** — `backend/DEPENDENCY_INVENTORY.md` reviewed for patch advisories

## Deploy

- [ ] **Rolling deploy** — `docker compose up -d --no-deps backend frontend` (zero-downtime)
- [ ] **Migration runs** — `migrate.py` via advisory-lock guard (only one replica)
- [ ] **Pre-migration backup** — captured and verified before new code starts
- [ ] **Health gate** — `/health/ready` returns 200 (DB, Redis, storage, notifications OK)
- [ ] **Smoke tests** — `./infra/scripts/smoke.sh` (full public-API walk)
- [ ] **Metrics check** — `/metrics` returns Prometheus data (no NaN, no stale counters)
- [ ] **Logs check** — structured JSON, `request_id` on every line, no ERROR/WARN spikes

## Post-deploy

- [ ] **SSE connects** — open `/api/notifications/stream` in browser, see `event: connected`
- [ ] **Notification delivery** — create a request, verify pharmacist sees the notification
- [ ] **Image upload works** — upload a prescription photo, verify it renders on both sides
- [ ] **Rate limits active** — hit `/auth/login` 11 times in 60s, get 429
- [ ] **Maintenance mode** — `POST /maintenance/on` with `MAINTENANCE_SECRET`, verify 503 on all endpoints

## Monitoring

- [ ] **Sentry errors** — zero new issues in the last deploy window
- [ ] **Prometheus targets** — all targets UP (`up == 1`), `infra/monitoring/prometheus/prometheus.yml` correct
- [ ] **Alert rules** — `infra/monitoring/prometheus/alerts.yml` loaded (check `/alerts` UI), 5 rules present
- [ ] **Alertmanager** — `infra/monitoring/alertmanager/alertmanager.yml` valid; `ALERT_WEBHOOK_URL` set
- [ ] **Grafana dashboard** — "Pharmy Production Overview" loaded (24 panels across 6 sections), 15s auto-refresh
- [ ] **Grafana datasource** — Prometheus datasource points at `http://prometheus:9090`, no "No data" errors
- [ ] **Business metrics visible** — create a request → `medication_requests_created_total` increments
- [ ] **Weekly restore verify** — `.github/workflows/weekly-restore-verify.yml` last green run
- [ ] **Upload expiry** — oldest `uploads/*` cleaned up after `UPLOAD_RETENTION_DAYS`
- [ ] **Backup retention** — `BACKUP_RETENTION_DAYS` (14) honoured, pre-migration backups kept 30

## DR (run quarterly)

- [ ] **Disaster recovery** — `./infra/scripts/disaster-recovery.sh` completes without error
- [ ] **Backup encryption** — `openssl enc -d -aes-256-cbc -pbkdf2` decrypts a backup from 30 days ago
- [ ] **Secret rotation** — `JWT_SECRET_KEY`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD` rotated last
