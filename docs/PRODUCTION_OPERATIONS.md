# Pharmy — Production Operations

> Single entry-point for running Pharmy in production. Each section
> points at the focused runbook that actually contains the procedure;
> this file is the index.

## What this is

A consolidated index of every operational concern for a self-hosted
Pharmy deployment. The detailed procedures live in specialised
documents; the goal of this file is to make sure an on-call operator
can find the right runbook in 30 seconds.

## What this is NOT

This file is **not** a substitute for the specialised docs. It will not
duplicate the step-by-step commands — it links to them. The one
exception is the on-call decision tree below, which has to live here
because it's the entry point.

## Quick links

| Concern              | Document                                     |
|----------------------|----------------------------------------------|
| Initial deployment   | [`DEPLOYMENT.md`](DEPLOYMENT.md)             |
| Disaster recovery    | [`DISASTER-RECOVERY.md`](DISASTER-RECOVERY.md) |
| Host firewall        | [`FIREWALL.md`](FIREWALL.md)                 |
| SSH hardening        | [`SSH-HARDENING.md`](SSH-HARDENING.md)       |
| Health probes        | [`HEALTHCHECKS.md`](HEALTHCHECKS.md)         |
| VPS portability      | [`VPS-PORTABILITY.md`](VPS-PORTABILITY.md)   |
| Production phase report | [`PHASE_F8_PRODUCTION_REPORT.md`](../PHASE_F8_PRODUCTION_REPORT.md) |
| F8.5 hardening phase | [`PHASE_F8_5_REPORT.md`](../PHASE_F8_5_REPORT.md) |
| Load testing         | [`../k6/README.md`](../k6/README.md)         |

## On-call decision tree

```
Is the app reachable on the public URL?
├── No → check nginx container, then backend container
│       (docker compose ps, docker compose logs --tail=200 <service>)
│       └── If nginx is down, see "Updating nginx" below
├── 5xx response from /health/ready?
│   ├── DB not ready → check postgres container
│   │   └── See infra/scripts/wait-for-healthy.sh + DISASTER-RECOVERY.md
│   ├── Redis not ready → check redis container (uncommon; redis is
│   │   stateless on the read path)
│   └── App exception → check /var/log/pharmy/backend.log
└── Yes → check the alert log
    ├── backup_failed → see "Restore" below
    ├── backup_corrupted → restore the latest good backup
    ├── high_error_rate → check Sentry, then backend logs
    ├── upload_disk_full → free disk OR move uploads to S3
    └── rate_limit_high → expected under attack; do not page
```

## Deployment

* **First-time install** — `DEPLOYMENT.md` § "Initial bring-up"
* **Subsequent deploys** — automatic via the `deploy.yml` GitHub Actions
  workflow (no manual SSH needed for code changes; for infra changes
  see "Updating Docker" below)
* **Rollback** — automatic, triggered by any failed health check in
  `deploy.yml`. The previous image tag is restarted and the new tag is
  marked as failed in the GitHub Actions run. Manual rollback:
  `ssh $DEPLOY_HOST "cd $DEPLOY_PATH && IMAGE_TAG=<previous> docker compose -f docker-compose.production.yml up -d --no-deps backend frontend"`

## Rollback

A "rollback" means: stop the new code, restart the old code, keep the
old DB. The pre-migration backup (Phase F8.5 Part 2) is the safety net
for the only rollback case that touches the database — a destructive
Alembic migration.

| Trigger                       | Rollback action                                          |
|-------------------------------|----------------------------------------------------------|
| New code is unhealthy         | `deploy.yml` `Rollback on failure` step                  |
| Migration succeeded but app broke | Same as above (no DB rollback needed)                |
| Migration partially failed    | Restore the `*-pre-<tag>.sql.gz.enc` from `backups/`    |
| Database corruption           | `DISASTER-RECOVERY.md` (full restore from latest good)  |

## Restore

Two restore paths exist; the difference is the data source.

1. **One-off restore from the latest daily backup** —
   `infra/scripts/disaster-recovery.sh` (interactive, prompts before
   clobbering anything). Used when the current DB is broken but the
   most recent backup is healthy. Estimated RTO: 5–15 minutes for a
   1 GB DB.
2. **Restore + verify on a schedule** — `infra/scripts/verify-backup.sh`
   spins up a throwaway postgres, restores the latest encrypted
   backup, runs the smoke query, and tears down. Use this in cron to
   catch silent corruption; the script is idempotent and safe to run
   as often as you like.

Encrypted backups (Phase F8.5 Part 5) decrypt with the key in
`infra/secrets/backup_encryption_key`. The key file is mode 600; never
commit it. To rotate, generate a new key with
`openssl rand -out infra/secrets/backup_encryption_key 32` and run
`./infra/scripts/init-secrets.sh` (which is a no-op when the key
exists). Old backups encrypted with the previous key will need to be
re-encrypted or kept alongside the previous key.

## Monitoring

The monitoring stack (Prometheus + Grafana + Alertmanager) is brought
up by `docker-compose.monitoring.yml`. The full architecture is in
`PHASE_F8_PRODUCTION_REPORT.md` § "Monitoring architecture".

Things to look at first when on call:

* Grafana → **Pharmy Backend** dashboard → request rate + 5xx + p(95)
* Grafana → **Host** dashboard → CPU + memory + disk
* Grafana → **Postgres** dashboard → active connections + slow queries
* Grafana → **Redis** dashboard → memory + hit rate

Alerts fire to the webhook configured by `ALERT_WEBHOOK_URL` (Discord
or Slack — see `infra/monitoring/alert_webhook.py` for the
translator). Eleven rules are defined in `infra/monitoring/alerts.yml`.

## Alerts

Quick reference for the eleven rules; see `alerts.yml` for thresholds.

| Alert                       | Severity | What to do                          |
|-----------------------------|----------|-------------------------------------|
| `BackendDown`               | critical | Restart backend; check `docker compose ps` |
| `BackendHighErrorRate`      | critical | Check Sentry; read `backend.log`    |
| `BackendHighLatency`        | warning  | Check DB + Redis; consider scale-out |
| `PostgresDown`              | critical | Restart; check disk                 |
| `PostgresTooManyConnections`| warning  | Check for connection leak           |
| `PostgresReplicationLag`    | warning  | Check replica; pause deploys        |
| `RedisDown`                 | critical | Restart; cache loss is recoverable  |
| `RedisHighMemory`           | warning  | Reduce `maxmemory` or scale         |
| `DiskSpaceLow` (80/90/95%)  | tiered   | Free disk, then move to S3          |
| `BackupFailed`              | critical | Investigate; restore may be needed   |
| `BackupMissing`             | critical | Run `./infra/scripts/disaster-recovery.sh` to repair |

## Scaling

A single-host deployment is the supported target; it scales
horizontally up to about 5 000 concurrent VU before backend's
`pids_limit: 500` (Phase F8.5 Part 3) becomes the bottleneck.

| Concern           | What to do                              | Doc              |
|-------------------|-----------------------------------------|------------------|
| Vertical scaling  | Bigger VPS; resource limits in `docker-compose.production.yml` | `VPS-PORTABILITY.md` |
| Horizontal scaling| Add a 2nd backend service + load balancer (NOT yet in compose) | Future work — see `PHASE_F8_5_REPORT.md` |
| Upload storage    | Switch from `STORAGE_BACKEND=local` to `s3` (Cloudflare R2 / MinIO). DB schema unchanged. | `backend/app/core/storage.py` |
| Notifications     | Switch from `NOTIFICATION_PROVIDERS=inapp` to `inapp,sms` (Twilio stub provided). | `backend/app/core/notifications.py` |

## Updating Docker

`docker compose -f docker-compose.production.yml pull` does the right
thing for the prebuilt images. For infrastructure changes
(`docker-compose.production.yml`, `docker-compose.monitoring.yml`,
Dockerfiles, `infra/`):

1. Edit locally, commit, push.
2. `cd backend && ./infra/scripts/wait-for-healthy.sh` after the next
   CI run.
3. For changes that add or rename secrets, run
   `./infra/scripts/init-secrets.sh` on the host first.

## Updating PostgreSQL

The DB schema is managed by Alembic. To update Postgres itself
(minor or major version):

1. Pin the new image in `docker-compose.production.yml`.
2. `pg_dump` (already done by the daily backup cron).
3. `docker compose -f docker-compose.production.yml pull postgres`.
4. `docker compose -f docker-compose.production.yml up -d --no-deps postgres`.
5. Watch the migration run + new version come up via
   `./infra/scripts/wait-for-healthy.sh`.

For a major-version upgrade, the safe path is the
`disaster-recovery.sh` workflow: dump from the old, restore into the
new, switch the service name.

## Updating Redis

AOF is enabled (`infra/redis/redis.conf` `--appendonly yes`); the
data dir survives container restarts. To upgrade Redis itself:

1. Pin the new image in `docker-compose.production.yml`.
2. `docker compose -f docker-compose.production.yml pull redis`.
3. `docker compose -f docker-compose.production.yml up -d --no-deps redis`.
4. Verify with `./infra/scripts/wait-for-healthy.sh`.

The cache is best-effort; data loss on a major upgrade is acceptable
(it repopulates from the DB). Do NOT run this during a deploy.

## Updating certificates

The certbot sidecar renews automatically every 12h. To force a
renewal after a manual `PUBLIC_DOMAIN` change:

```bash
ssh $DEPLOY_HOST "cd $DEPLOY_PATH && docker compose -f docker-compose.production.yml run --rm certbot certonly --webroot -w /var/www/certbot -d \$PUBLIC_DOMAIN --force-renewal"
```

The post-hook in `infra/scripts/certbot-renew-hook.sh` reloads nginx.

## Secret rotation

Every secret has a documented procedure with preparation, rotation,
verification, rollback, and expected downtime. The four production
secrets are listed below in the order you should rotate them during a
scheduled maintenance window.

### General preparation (apply to every rotation)

1. **Announce the window** — a 15-minute maintenance banner is enough
   for most rotations (see [§ Maintenance mode](#maintenance-mode)).
2. **Snapshot the current state** — copy every secret file under
   `infra/secrets/` to `infra/secrets/.pre-rotation-<timestamp>/` so
   you can roll back in one `cp -r` if anything goes wrong.
3. **Test the new value offline** — generate the new value locally
   and run `backend/.venv/Scripts/python.exe -m pytest` against a
   throwaway DB seeded with the new value. This catches "I fat-fingered
   the key" issues BEFORE the production switch.
4. **Have the rollback command ready** — for every rotation, write
   the exact rollback to a notepad. `cp -r .pre-rotation-*/` over the
   live secret files + `docker compose up -d --force-recreate <service>`
   is the universal recovery.

### JWT signing key

* **Downtime:** ~5 minutes. All in-flight user sessions are
  invalidated — every user must re-authenticate. The API itself
  remains available.
* **Preparation:** none.
* **Rotation:**
  ```bash
  cd ${DEPLOY_PATH}
  cp -r infra/secrets .pre-rotation-jwt-$(date +%s)
  python3 -c "import secrets; print(secrets.token_urlsafe(64))" > infra/secrets/jwt_secret.txt
  chmod 600 infra/secrets/jwt_secret.txt
  docker compose -f docker-compose.production.yml up -d --force-recreate backend
  ```
* **Verification:** `curl -fsS https://${PUBLIC_DOMAIN}/health/ready`
  returns `ok`, then `curl -X POST https://${PUBLIC_DOMAIN}/auth/login
  -d '{"phone":"...","password":"..."}' -H 'Content-Type: application/json'`
  returns a 200 with a `access_token`. Decode the token's first
  segment with `jq -R @base64d` to confirm a fresh `iat`.
* **Rollback:** `cp -r .pre-rotation-jwt-*/infra/secrets/* infra/secrets/`
  + `docker compose up -d --force-recreate backend`. Old tokens become
  valid again (they were signed by the old key).

### PostgreSQL password

* **Downtime:** ~30 seconds. The `postgres` container restarts; the
  `backend` container reconnects via the entrypoint that rewrites
  `pgpass.txt`.
* **Preparation:** none beyond the general snapshot.
* **Rotation:**
  ```bash
  cd ${DEPLOY_PATH}
  cp -r infra/secrets .pre-rotation-pg-$(date +%s)
  NEW_PG="$(openssl rand -hex 24)"
  # Update .env.secrets
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=${NEW_PG}|" .env.secrets
  ./infra/scripts/init-secrets.sh   # rewrites the secret files
  docker compose -f docker-compose.production.yml restart postgres
  # Wait for postgres healthcheck
  ./infra/scripts/wait-for-healthy.sh postgres 60
  docker compose -f docker-compose.production.yml restart backend
  ./infra/scripts/wait-for-healthy.sh backend 60
  ```
* **Verification:** `psql -h postgres -U ${POSTGRES_USER:-pharmy}
  -d ${POSTGRES_DB:-pharmy} -c '\dt'` lists the tables. Then run a
  smoke query via the public API.
* **Rollback:** `cp -r .pre-rotation-pg-*/infra/secrets/* infra/secrets/`
  + restart both containers. The new password is forgotten by the
  app until next rotation.

### Redis password

* **Downtime:** ~30 seconds. Cache is best-effort; some stale-cache
  reads may be slightly off after the restart but the next read
  re-populates from the DB.
* **Preparation:** none.
* **Rotation:**
  ```bash
  cd ${DEPLOY_PATH}
  cp -r infra/secrets .pre-rotation-redis-$(date +%s)
  NEW_REDIS="$(openssl rand -hex 24)"
  sed -i "s|^REDIS_PASSWORD=.*|REDIS_PASSWORD=${NEW_REDIS}|" .env.secrets
  ./infra/scripts/init-secrets.sh
  docker compose -f docker-compose.production.yml restart redis
  ./infra/scripts/wait-for-healthy.sh redis 30
  docker compose -f docker-compose.production.yml restart backend
  ```
* **Verification:** `docker compose exec redis redis-cli -a
  "${NEW_REDIS}" PING` returns `PONG`. Public healthcheck returns ok.
* **Rollback:** same pattern — restore `.pre-rotation-redis-*`.

### Backup encryption key

* **Downtime:** none for the live app. The new key only encrypts
  future backups; old backups encrypted with the old key remain
  readable via the key that encrypted them.
* **Critical:** keep the OLD key in cold storage after rotation, OR
  the old backups become permanently unreadable. The recommended
  pattern is to keep N-1 historical keys in a separate
  `infra/secrets/.archive/keys-<timestamp>/` directory.
* **Rotation:**
  ```bash
  cd ${DEPLOY_PATH}
  cp -r infra/secrets .pre-rotation-bk-$(date +%s)
  openssl rand -out infra/secrets/backup_encryption_key 32
  chmod 600 infra/secrets/backup_encryption_key
  # Move the old key to archive (DO NOT delete)
  mkdir -p infra/secrets/.archive/keys-$(date +%s)
  cp .pre-rotation-bk-*/backup_encryption_key infra/secrets/.archive/keys-$(date +%s)/
  # Restart the backup container so it picks up the new key
  docker compose -f docker-compose.production.yml restart backup
  # Verify the new key works by running verify-backup.sh against an
  # old backup (it should still decrypt, using whichever key matches)
  # then trigger one fresh backup and verify it can be decrypted.
  ./infra/scripts/verify-backup.sh
  ```
* **Verification:** the verify script above ends with `[verify] backup
  ... restored and verified OK` if both the OLD and the NEW key are
  present in the archive. If you only have the new key, decrypt the
  most recent backup and run the smoke query.
* **Rollback:** `cp .pre-rotation-bk-*/backup_encryption_key
  infra/secrets/backup_encryption_key` + `docker compose restart
  backup`. New backups created between rotation and rollback will
  need to be re-encrypted with the rolled-back key (one-off script
  not shipped — the rotate is a rare operation).

## Production environment protection

The deploy workflow uses GitHub Environments to gate production. The
configuration lives in the repo's **Settings → Environments**, not in
the workflow file (which only references `environment: production`).

### Required setup (one-time, by a repo admin)

1. **Settings → Environments → New environment → `production`.**
2. **Required reviewers:** add 1–2 team members who are NOT the
   developer merging the change. A deploy PR can only reach
   production after a reviewer clicks Approve in the Environment
   approval pane.
3. **Wait timer:** set to 0 minutes (the pre-migration safety net
   already provides a few minutes of "wait for backup to complete"
   time before any new code touches the DB).
4. **Deployment branches:** restrict to `main` and `master`. PRs
   from feature branches must merge to a protected branch first.
5. **Environment secrets:** if you need per-environment secrets (e.g.
   a `SMOKE_TEST_PHONE` that's different for staging vs production),
   set them under the `production` environment rather than the repo.
6. **Environment variables:** `PUBLIC_DOMAIN`, `ALERT_WEBHOOK_URL` go
   here so they're not visible to forks.

### Branch protection (Settings → Branches → `main`)

* **Require a pull request before merging:** on.
* **Required approvals:** 1.
* **Dismiss stale approvals on new push:** on.
* **Require status checks:** the `backend-ci` and `frontend-ci`
  workflows must pass.
* **Require linear history:** recommended (no merge commits).
* **Do not allow force pushes:** on.
* **Do not allow deletions:** on.

### Emergency rollback procedure

If a deploy needs to be reverted BEFORE the next deploy:

1. `ssh $DEPLOY_USER@$DEPLOY_HOST "cd $DEPLOY_PATH"`
2. Find the previous tag: `cat .current-tag` is the current; the
   previous one is in the GH Actions deploy log (the "Rollback on
   failure" step echoes it).
3. `IMAGE_TAG=<previous-tag> docker compose -f
   docker-compose.production.yml up -d --no-deps backend frontend`
4. `./infra/scripts/wait-for-healthy.sh backend 60`
5. `./infra/scripts/wait-for-healthy.sh frontend 60`
6. Open a follow-up PR explaining what went wrong + a remediation
   plan. Do NOT disable the production environment as the "fix".

## Maintenance mode

A single config flag puts the public origin into a maintenance state
without touching the backend, the database, or the health probes
(used by container orchestration, not by users).

### What happens when the maintenance sentinel is present

* The backend rejects user-facing requests with **HTTP 503** + a
  `Retry-After: 300` header. The response body is a static HTML
  page (served by nginx) with the operator's chosen text.
* The **health endpoints** (`/health/live`, `/health/ready`) remain
  accessible — docker / load balancers keep the containers
  "healthy", so no restart cascade.
* The **admin endpoints** (`/admin/*`) remain accessible so an
  operator can still suspend users / review the audit log while the
  site is in maintenance.
* **Internal Docker communication** is unaffected — the backend can
  still reach Postgres / Redis. Only the public-facing nginx layer
  intercepts.
* The **SSE notification stream** is paused client-side; clients see
  a clean reconnect on the retry interval.

### Enabling maintenance mode (one command)

```bash
ssh $DEPLOY_USER@$DEPLOY_HOST "cd $DEPLOY_PATH && \
  docker compose -f docker-compose.production.yml exec backend \
  python -c 'import os; open(\"/tmp/maintenance.on\", \"w\").write(\"1\")' && \
  docker compose -f docker-compose.production.yml exec frontend \
  touch /etc/nginx/conf.d/maintenance.on && \
  docker compose -f docker-compose.production.yml exec frontend \
  nginx -s reload"
```

The flag is a file on each container's filesystem; nginx's
`if (-f /etc/nginx/conf.d/maintenance.on)` block switches to the 503
page without restarting anything. To exit, delete the file and
reload nginx again.

### GitHub Actions auto-maintenance during destructive migrations

If a future migration is risky enough to warrant a "freeze the
public", the deploy workflow can be extended to enable maintenance
before the migration step and disable it after the smoke tests pass.
The current `deploy.yml` does NOT do this automatically — it relies
on the pre-migration backup for safety. To opt in, wrap the
migration step with a maintenance toggle in the workflow. The
mechanism is the same file sentinel — the workflow can
`docker compose exec frontend touch /etc/nginx/conf.d/maintenance.on
&& docker compose exec frontend nginx -s reload` before the
migration and `rm` it after the smoke tests pass.

## Troubleshooting

### "I see the old name / old logo in the UI"

You are on a stale browser cache. Hard reload (Ctrl-Shift-R). If it
persists, the deploy did not run `npm run build` for the frontend (the
source was already renamed; the `dist/` directory is the build output).

### "Rate-limit 429s spike"

Expected under credential-stuffing attacks. The deployment includes a
per-IP and per-account limit on every sensitive endpoint; the metrics
are at `rate_limit_rejections_total{limiter,scope}` in `/metrics`.
Consider tightening `LOGIN_MAX_IP_FAILURES` (currently in
`backend/app/core/config.py`) if it persists.

### "Postgres is using 100% CPU"

A runaway query, almost always. `psql -c "SELECT pid, state, query_start, left(query, 200) FROM pg_stat_activity WHERE state != 'idle' ORDER BY query_start LIMIT 20;"` to find it. If it's an Alembic migration
the deploy pipeline is mid-flight; wait it out.

### "The frontend looks old"

The browser cached the HTML. Long cache is on the `/assets/*`
hashed URLs; `index.html` is `no-store`. Hard reload.

## Change log

* 2026-07-13 — F8.5: resource limits (Part 3), /api/v1/ passthrough
  (Part 15), pre-migration backup (Part 2), encrypted backups (Part 5),
  EXIF stripping (Part 4), rate-limit metrics (Part 9), k6 load
  testing (Part 13), this file (Part 19).
