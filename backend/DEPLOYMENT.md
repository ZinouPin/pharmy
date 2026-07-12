# Deployment Topology (Phase 14 O10)

This document records the SUPPORTED deployment configurations and the exact
behaviour of each subsystem under load, restart, and scaling. Every claim is
traceable to code.

## Supported topologies

### Topology A — Single worker, single container (BETA-RECOMMENDED)

```
                   +--- nginx :443 (TLS, HSTS)
                   |     |
                   |     v
                   |   app :8000  (uvicorn --workers 1)
                   |     |
                   v     v
            volumes    postgres :5432
            (uploads)    (pgdata)
```

`docker compose up -d` produces exactly this. **Every Phase 9–14 fix is
verified under this topology.** This is the configuration to launch beta with.

Supported subsystem behaviour:
- Migrations: `scripts/migrate.py` takes a Postgres advisory lock before
  running alembic — even a fast rolling restart cannot race (O3).
- Scheduler: APScheduler BackgroundScheduler in-process; one job set
  (`expire_requests`, `retention_cleanup`).
- Maintenance mode: DB-backed (`system_settings`), shared + durable (O2).
- Brute-force limits: DB-backed sliding windows (Phase 10).
- Health: `/health/live` (process+scheduler) and `/health/ready`
  (DB + migration-head + scheduler). LB routes on ready; orchestrator
  restarts on live.

### Topology B — Multiple app replicas behind a load balancer

`workers > 1` and `replicas > 1` are **conditionally supported** — two
configuration changes are required:

1. **Disable the in-process scheduler** on every replica, or the expiration
   and retention jobs will fire N times per tick. Set:

   ```
   SCHEDULER_EXPIRE_INTERVAL_SECONDS=0
   SCHEDULER_CLEANUP_INTERVAL_SECONDS=0
   ```

   …then run the jobs from a SINGLE external trigger, e.g. cron on one host
   (or a dedicated sidecar container):

   ```
   */5 * * * *  cd /opt/pharmy/backend && python scripts/run_expiration_job.py
   0 3 * * *    cd /opt/pharmy/backend && python scripts/run_cleanup_job.py
   ```

2. The migration advisory lock (O3) means rolling deploys are safe — each
   replica calls `scripts/migrate.py`; the first acquires the lock and runs
   alembic, the rest block then see head==target and skip.

**Topology B is NOT beta-launch-supported** until the external cron/sidecar
is wired. The code paths work, but the operational responsibility (single-host
scheduling) must be set up first. Stick with Topology A for the first 30 days.

## nginx / reverse proxy

nginx terminates TLS and is the ONLY network hop trusted to set
`X-Forwarded-For`. The app's `--forwarded-allow-ips` is restricted to the
nginx subnet (`10.0.0.0/8` + localhost) so a client reaching the app port
directly cannot spoof the header (O6). See `nginx/nginx.conf` for the full
config (HTTPS redirect, HSTS, body-size limit, websocket, security headers).

## Client IP security (ENG-004)

The app **never** reads the `X-Forwarded-For` header directly.  Client IP is
extracted exclusively from `request.client.host`, which the ASGI server
(uvicorn) sets from the TCP peer.  This makes spoofing impossible.

Two deployment modes exist:

| Mode | `TRUST_PROXY_HEADERS` | Uvicorn flags | Source of `client.host` |
|------|-----------------------|---------------|-------------------------|
| Development | `false` (default) | none | Direct TCP peer |
| Production | `true` | `--proxy-headers --forwarded-allow-ips=…` | Forwarded IP via nginx |

In **production**, uvicorn runs with `--proxy-headers` and
`--forwarded-allow-ips` scoped to the nginx subnet.  When a trusted proxy
(nginx) is the TCP peer, uvicorn replaces `request.client.host` with the
forwarded client IP from `X-Forwarded-For` (which nginx set from
`$remote_addr`, so it is authoritative).  A client that reaches the app port
directly (bypassing nginx) will have its direct IP as `request.client.host` —
any `X-Forwarded-For` it sends is **ignored**.

In **development**, uvicorn has no `--proxy-headers` flag.
`request.client.host` is always the direct TCP peer.  An attacker sending
a spoofed `X-Forwarded-For` header cannot influence the IP the app sees.

Set `TRUST_PROXY_HEADERS=true` in the production environment (it is already
the default in `docker-compose.yml`).  The setting is documentation-only; the
actual proxy trust is enforced by uvicorn's `--forwarded-allow-ips`.  Keep it
`false` in development.

## What happens on…

| Event | Behaviour |
|---|---|
| DB restart | `pool_pre_ping` detects the dead connection on next checkout and transparently reopens; no 500s (Phase 12 O3, verified live) |
| App pod crash mid-request | The service commits once at the end; an aborted request commits nothing. No partial state |
| App pod restart mid-deploy | The new pod blocks on the migration advisory lock; the old pod's in-flight requests drain or 503 cleanly |
| Scheduler crash mid-expire | The bulk UPDATE is one transaction; it rolls back and the next tick retries |
| Failed backup | `backup.sh` uses `set -euo pipefail`; exits non-zero, partial gz removed |
| Failed restore | `psql -v ON_ERROR_STOP=1` aborts on the first error; the DB is left as-is for re-attempt |
| Maintenance toggle during DB blip | Atomic with its audit row (O2): both commit or both roll back — no 'enabled without audit' state |
| Concurrent double-accept | Atomic conditional UPDATE (O1): exactly one wins, the other 409s, accepted_response_id immutable (O4) |

## Verification matrix (all run during Phase 14)

| Capability | Test | Status |
|---|---|---|
| Double-accept race | `tests/test_concurrency.py::test_double_accept_only_one_wins` | PASS |
| accept vs expire | `tests/test_concurrency.py::test_fulfill_vs_expire_only_one_wins` | PASS |
| Duplicate response | `tests/test_concurrency.py::test_duplicate_response_blocked` | PASS |
| Maintenance atomicity | `tests/test_maintenance_atomicity.py` (2 tests) | PASS |
| Lockout priming fix | `tests/test_lockout_priming.py` (2 tests) | PASS |
| Dynamic migration head | `tests/test_migration_head.py` (2 tests) | PASS |
| RBAC/IDOR boundaries | `tests/test_rbac.py` (12 tests) | PASS |
| Advisory lock serializes | live `pg_advisory_lock` blocking test | PASS |
| FK ON DELETE policies | live user-deletion end-to-end test | PASS |

## Conclusion on `workers > 1`

**Not officially beta-supported.** The code is safe for it (no process-local
state after Phase 14 O2), but the in-process scheduler must be disabled and
external scheduling wired. Documented as Topology B above. **Beta launches
with Topology A** (single worker); scaling to Topology B is a documented
post-beta step.

---

# Error Monitoring (ENG-004)

## How to enable Sentry

Set the `SENTRY_DSN` environment variable to a valid Sentry DSN (project key).
The SDK is initialised at application startup — it will begin capturing
unhandled exceptions automatically.

### Required environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `SENTRY_DSN` | *(empty)* | Sentry project DSN. **Empty = disabled.** |
| `SENTRY_ENVIRONMENT` | `development` | Environment tag on every event |
| `SENTRY_TRACES_SAMPLE_RATE` | `0.05` | Performance trace sampling (0.0–1.0) |

### Frontend (Vite)

| Variable | Default | Purpose |
|----------|---------|---------|
| `VITE_SENTRY_DSN` | *(empty)* | Sentry project DSN. **Empty = disabled.** |
| `VITE_SENTRY_ENVIRONMENT` | `development` | Environment tag on every event |

## How to disable Sentry

Leave `SENTRY_DSN` (back-end) or `VITE_SENTRY_DSN` (front-end) empty.
The Sentry SDK is never initialised. The application behaves exactly as if
the integration were absent — no performance overhead, no network calls.

## Development behaviour

- Sentry is **disabled by default** (both DSNs are empty in `.env.example`).
- Expected HTTP client errors (400, 401, 403, 404, 409, 422) are filtered by
  `before_send` and never reach Sentry.
- Request bodies are never captured (`max_request_body_size="never"`).
- Sensitive headers (Authorization, Cookie, X-API-Key) are stripped.

## Production behaviour

- Set `SENTRY_DSN` to the production project DSN.
- Set `SENTRY_ENVIRONMENT=production`.
- Unexpected 500 errors are automatically captured with full stack traces.
- Scheduler job failures are also reported to Sentry.
- The `before_send` hook strips PII before events are dispatched.
- No passwords, JWTs, cookies, medical images, or personal descriptions are
  sent to Sentry.

## Source maps (frontend)

Source map upload requires an automated release pipeline (e.g. GitHub Actions
+ `sentry-cli`). If no such pipeline exists, Sentry will display minified
stack traces, which are less readable but still useful for locating the error.
Add source map upload when a CI/CD pipeline is established.
