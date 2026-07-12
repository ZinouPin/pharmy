# Health Checks (Phase F8.19)

Every service in the production stack exposes a health probe. This file
documents what each one is, what it checks, and how it is wired.

## Summary

| Service | Endpoint / Probe | Checks | Wired in |
|---------|------------------|--------|----------|
| backend | `GET /health/live` | Process up + scheduler running | `Dockerfile` `HEALTHCHECK` |
| backend | `GET /health/ready` | Process + DB reachable + migrations at head | `docker-compose.production.yml` `app.healthcheck` |
| postgres | `pg_isready` | TCP + auth + DB | `docker-compose.production.yml` `db.healthcheck` |
| redis | `redis-cli ping` | TCP + auth | `docker-compose.production.yml` `redis.healthcheck` |
| frontend (nginx) | `wget /healthz` | HTTP 200 from local nginx | `Dockerfile` `HEALTHCHECK` |
| certbot | (none) | Cron-driven; restart on failure | compose `restart: unless-stopped` |
| backup | `test -f /backups/.last-success` | Last backup completed within 24h | `docker-compose.production.yml` `backup.healthcheck` |
| nginx (public) | `GET /healthz` | HTTP 200 | `nginx.production.conf` |
| monitoring | `GET /-/ready` | Prometheus up | `docker-compose.monitoring.yml` `prometheus.healthcheck` |
| monitoring | `GET /api/health` | Grafana up | `docker-compose.monitoring.yml` `grafana.healthcheck` |

## Backend `/health/live` vs `/health/ready`

The backend has TWO health endpoints. They are intentionally different:

* **`/health/live`** — the process is up and the scheduler is running.
  * Used by the Docker `HEALTHCHECK` directive.
  * A liveness failure causes the orchestrator to **restart the
    container** (the process is wedged).
  * Does NOT check the database; a DB outage is a readiness failure,
    not a liveness failure — restarting the app won't fix the DB.

* **`/health/ready`** — the process is up, the scheduler is running,
  the database is reachable, and the schema migrations are at head.
  * Used by the load balancer / compose `depends_on: service_healthy`.
  * A readiness failure **takes the pod out of the load-balancer pool**
    (but does not restart it; the pod is fine, its dependencies aren't).
  * Used by the CD pipeline (Phase F8.15) to gate a deploy.

This split (liveness = process-only, readiness = dependencies) follows
the Kubernetes pattern and prevents the classic "DB hiccup causes all
pods to restart" failure mode.

## Verifying the stack

After a fresh deploy, run:

```bash
# All backend pods
for svc in backend frontend postgres redis; do
  echo -n "${svc}: "
  docker compose -f docker-compose.production.yml ps ${svc} | tail -1 | awk '{print $(NF-2)}'
done

# Health endpoint over the public internet
curl -fsS https://${PUBLIC_DOMAIN}/health/ready
# {"status":"ok","checks":{"database":"ok","migrations":"ok","scheduler":"ok"}}

# SSE smoke test (should return event-stream with hello frame)
curl -N -H "Authorization: Bearer ${TOKEN}" https://${PUBLIC_DOMAIN}/api/notifications/stream
```

## Failure-mode behaviour

| Symptom | Likely cause | Where to look |
|---------|--------------|---------------|
| `backend` keeps restarting | `/health/live` failing → scheduler crashed | container logs (`docker logs pharmy-backend-1`) |
| `backend` reported as unhealthy but not restarting | `/health/ready` failing → DB down or migrations not at head | container logs + postgres health |
| `postgres` unhealthy | `pg_isready` failing | container logs; `docker exec pharmy-postgres-1 pg_isready` |
| `redis` unhealthy | auth failure or OOM | container logs; `docker exec pharmy-redis-1 redis-cli -a $PING ping` |
| `frontend` unhealthy | nginx config syntax error or missing cert | `docker logs pharmy-frontend-1`; `docker exec pharmy-frontend-1 nginx -t` |
| `backup` unhealthy | no successful backup in 24h | `/backups/` volume; backup container logs |
| `certbot` keeps exiting | rate limit or DNS problem | `docker logs pharmy-certbot-1` |

## Adding a new service

When adding a new service to the stack, give it a `healthcheck:` block
in compose. The probe should:

1. **Be cheap.** No DB queries or external API calls.
2. **Reflect a meaningful "ready" state.** A process that is up but
   still loading config is not ready; a process that has not yet
   received its first request is fine.
3. **Have a sensible start_period.** Most services need 10-30s to
   initialize; setting `start_period` to that value avoids spurious
   "unhealthy" states during boot.
4. **Be reachable from docker.** The `test:` array runs inside the
   container, so use commands available there (not host binaries).
